import { useEffect, useRef, useState } from 'react';
import {
    addDoc,
    collection,
    getDocs,
    limit,
    onSnapshot,
    orderBy,
    query,
    serverTimestamp,
    Timestamp,
    where,
    writeBatch,
} from 'firebase/firestore';
import { onAuthStateChanged } from 'firebase/auth';
import { auth, db } from '../firebase-config';
import { compressImage, formatBytes } from '../utils/compressImage';
import ImageResizeModal from './ImageResizeModal';

const MESSAGE_RETENTION_DAYS = 7; // Change to 14 for 2-week retention
const MESSAGE_RETENTION_MS = MESSAGE_RETENTION_DAYS * 24 * 60 * 60 * 1000;
const CLEANUP_BATCH_LIMIT = 200;
const MAX_TOTAL_IMAGES_LENGTH = 750_000; // Combined data URL cap to stay under Firestore's 1 MB doc limit

// eslint-disable-next-line react/prop-types
function Chat({ room, onLeaveRoom, onSignOut }) {
    const [messages, setMessages] = useState([]);
    const [newMessage, setNewMessage] = useState("");
    const [currentUser, setCurrentUser] = useState(() => auth.currentUser);
    const [pendingImages, setPendingImages] = useState([]);
    const [editingImageId, setEditingImageId] = useState(null);
    const [isCompressing, setIsCompressing] = useState(false);
    const [isSending, setIsSending] = useState(false);
    const [errorMessage, setErrorMessage] = useState("");
    const [lightboxImage, setLightboxImage] = useState(null);
    const messagesEndRef = useRef(null);
    const fileInputRef = useRef(null);

    useEffect(() => {
        const unsubscribeAuth = onAuthStateChanged(auth, (user) => {
            setCurrentUser(user);
        });
        return () => unsubscribeAuth();
    }, []);

    useEffect(() => {
        const cutoffTimestamp = Timestamp.fromDate(
            new Date(Date.now() - MESSAGE_RETENTION_MS)
        );
        const messagesRef = collection(db, "messages");
        const queryMessages = query(
            messagesRef,
            where("room", "==", room),
            where("createdAt", ">=", cutoffTimestamp),
            orderBy("createdAt")
        );
        const unsubscribe = onSnapshot(queryMessages, (snapshot) => {
            const fetchedMessages = [];
            snapshot.forEach((doc) => {
                fetchedMessages.push({ ...doc.data(), id: doc.id });
            });
            setMessages(fetchedMessages);
        });

        let cancelled = false;
        const cleanupExpiredMessages = async () => {
            try {
                const expiredQuery = query(
                    messagesRef,
                    where("room", "==", room),
                    where("createdAt", "<", cutoffTimestamp),
                    limit(CLEANUP_BATCH_LIMIT)
                );
                const expiredSnapshot = await getDocs(expiredQuery);
                if (cancelled || expiredSnapshot.empty) return;

                const batch = writeBatch(db);
                expiredSnapshot.forEach((docSnap) => {
                    batch.delete(docSnap.ref);
                });
                await batch.commit();
            } catch (error) {
                // Non-fatal if Firestore rules restrict client-side deletes
                console.warn("Skipped expired message cleanup:", error);
            }
        };

        cleanupExpiredMessages();

        return () => {
            cancelled = true;
            unsubscribe();
        };
    }, [room]);

    useEffect(() => {
        messagesEndRef.current?.scrollIntoView({ behavior: "smooth" });
    }, [messages]);

    const clearPendingImages = () => {
        setPendingImages([]);
        setEditingImageId(null);
        if (fileInputRef.current) {
            fileInputRef.current.value = "";
        }
    };

    const removePendingImage = (id) => {
        setPendingImages((prev) => prev.filter((img) => img.id !== id));
        if (editingImageId === id) {
            setEditingImageId(null);
        }
    };

    const addImagesFromFiles = async (files) => {
        const imageFiles = Array.from(files || []).filter((file) =>
            file.type?.startsWith("image/")
        );
        if (imageFiles.length === 0) return;

        setErrorMessage("");
        setIsCompressing(true);

        try {
            const compressedItems = [];
            for (const file of imageFiles) {
                const compressed = await compressImage(file);
                compressedItems.push({
                    id: `${Date.now()}-${Math.random().toString(36).slice(2, 8)}`,
                    file,
                    name: file.name || `pasted-image-${Date.now()}.png`,
                    ...compressed,
                });
            }

            setPendingImages((prev) => {
                const currentLength = prev.reduce((sum, img) => sum + img.dataUrl.length, 0);
                let runningLength = currentLength;
                const accepted = [];
                let rejectedCount = 0;

                for (const item of compressedItems) {
                    if (runningLength + item.dataUrl.length <= MAX_TOTAL_IMAGES_LENGTH) {
                        accepted.push(item);
                        runningLength += item.dataUrl.length;
                    } else {
                        rejectedCount += 1;
                    }
                }

                if (rejectedCount > 0) {
                    setErrorMessage(
                        `${rejectedCount} image(s) skipped to stay under the 1 MB message size limit. You can resize existing images or send in another message.`
                    );
                }

                return [...prev, ...accepted];
            });
        } catch (error) {
            setErrorMessage(error.message || "Could not process the selected image(s).");
        } finally {
            setIsCompressing(false);
            if (fileInputRef.current) {
                fileInputRef.current.value = "";
            }
        }
    };

    const handleImageSelect = async (e) => {
        await addImagesFromFiles(e.target.files);
    };

    const handlePaste = async (e) => {
        const clipboardItems = e.clipboardData?.items;
        if (!clipboardItems) return;

        const pastedFiles = [];
        for (const item of clipboardItems) {
            if (item.kind === "file" && item.type?.startsWith("image/")) {
                const file = item.getAsFile();
                if (file) pastedFiles.push(file);
            }
        }

        if (pastedFiles.length > 0) {
            e.preventDefault();
            await addImagesFromFiles(pastedFiles);
        }
    };

    const handleApplyResize = (id, updated) => {
        setErrorMessage("");
        setPendingImages((prev) => {
            const otherLength = prev
                .filter((img) => img.id !== id)
                .reduce((sum, img) => sum + img.dataUrl.length, 0);

            if (otherLength + updated.dataUrl.length > MAX_TOTAL_IMAGES_LENGTH) {
                setErrorMessage(
                    "Resized image exceeds the 1 MB combined message limit. Try a smaller dimension or lower quality."
                );
                return prev;
            }

            return prev.map((img) => (img.id === id ? { ...img, ...updated } : img));
        });
        setEditingImageId(null);
    };

    const sendMessage = async () => {
        const trimmedMessage = newMessage.trim();
        if ((!trimmedMessage && pendingImages.length === 0) || isSending || isCompressing) return;

        const activeUser = currentUser || auth.currentUser;
        if (!activeUser) return;

        const pendingText = trimmedMessage;
        const imagesToSend = pendingImages;

        setErrorMessage("");
        setIsSending(true);
        setNewMessage("");
        clearPendingImages();

        try {
            await addDoc(collection(db, "messages"), {
                text: pendingText,
                ...(imagesToSend.length > 0
                    ? { images: imagesToSend.map((img) => img.dataUrl) }
                    : {}),
                createdAt: serverTimestamp(),
                expiresAt: Timestamp.fromDate(new Date(Date.now() + MESSAGE_RETENTION_MS)),
                user: activeUser.displayName || "Anonymous",
                uid: activeUser.uid,
                room,
            });
        } catch (error) {
            console.error("Failed to send message:", error);
            setNewMessage(pendingText);
            if (imagesToSend.length > 0) {
                setPendingImages(imagesToSend);
            }
            setErrorMessage("Failed to send message. Please try again.");
        } finally {
            setIsSending(false);
        }
    };

    const handleSubmit = async (e) => {
        e.preventDefault();
        await sendMessage();
    };

    const handleKeyDown = (e) => {
        if (e.key === "Enter" && !e.shiftKey) {
            e.preventDefault();
            sendMessage();
        }
    };

    const formatTime = (timestamp) => {
        if (!timestamp?.toDate) return "";
        return timestamp.toDate().toLocaleTimeString([], {
            hour: "2-digit",
            minute: "2-digit",
        });
    };

    return (
        <div className='h-dvh w-full flex flex-col bg-slate-900 p-3 sm:p-5'>
            <div className='chat-app flex flex-col flex-1 min-h-0 w-full max-w-5xl mx-auto bg-slate-900/90 backdrop-blur-md border border-slate-700/80 rounded-2xl shadow-2xl p-4 sm:p-6'>
                <div className='header shrink-0 text-white flex flex-wrap items-center justify-between border-b border-slate-700/80 pb-3 sm:pb-4 mb-3 sm:mb-4 gap-3'>
                    <div className='flex items-center gap-3'>
                        <h1 className='font-bold text-xl sm:text-2xl font-mono tracking-tight text-teal-400'>
                            Connectify
                        </h1>
                        <div className='inline-flex items-center gap-2 bg-slate-800 border border-slate-700 px-3 py-1 rounded-full text-xs sm:text-sm font-mono text-slate-200'>
                            <span className='w-2 h-2 rounded-full bg-teal-400'></span>
                            <span>Room: {room}</span>
                        </div>
                    </div>

                    <div className='flex items-center gap-2 ml-auto'>
                        {onLeaveRoom && (
                            <button
                                type='button'
                                onClick={onLeaveRoom}
                                className='inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded-full text-xs sm:text-sm font-medium text-slate-200 bg-slate-800 border border-slate-700 hover:bg-slate-700 hover:text-white transition'
                            >
                                <svg className='w-4 h-4' fill='none' stroke='currentColor' viewBox='0 0 24 24' xmlns='http://www.w3.org/2000/svg'>
                                    <path strokeLinecap='round' strokeLinejoin='round' strokeWidth='2' d='M15 19l-7-7 7-7' />
                                </svg>
                                <span>Leave Room</span>
                            </button>
                        )}
                        {onSignOut && (
                            <button
                                type='button'
                                onClick={onSignOut}
                                className='px-4 py-1.5 rounded-full text-xs sm:text-sm font-semibold text-white bg-red-600 hover:bg-red-500 transition shadow-md'
                            >
                                Sign Out
                            </button>
                        )}
                    </div>
                </div>

                <div className='messages flex-1 min-h-0 flex flex-col gap-3 text-white bg-slate-950/60 border border-slate-800 p-4 rounded-xl overflow-y-auto'>
                    {messages.length === 0 ? (
                        <div className='flex-1 flex items-center justify-center text-slate-500 text-sm font-mono'>
                            No messages yet. Start the conversation!
                        </div>
                    ) : (
                        messages.map((message) => {
                            const isOwnMessage = message.uid
                                ? message.uid === currentUser?.uid
                                : Boolean(currentUser?.displayName) && message.user === currentUser.displayName;
                            const timeLabel = formatTime(message.createdAt);

                            const messageImages = Array.isArray(message.images)
                                ? message.images
                                : message.imageUrl
                                    ? [message.imageUrl]
                                    : [];

                            return (
                                <div
                                    key={message.id}
                                    className={`flex w-full ${isOwnMessage ? 'justify-end' : 'justify-start'}`}
                                >
                                    <div
                                        className={`flex flex-col max-w-[78%] sm:max-w-[70%] ${
                                            isOwnMessage ? 'items-end' : 'items-start'
                                        }`}
                                    >
                                        <span
                                            className={`text-xs font-medium mb-1 px-1 ${
                                                isOwnMessage ? 'text-teal-300' : 'text-slate-400'
                                            }`}
                                        >
                                            {isOwnMessage ? 'You' : message.user}
                                        </span>
                                        <div
                                            className={`px-4 py-2.5 rounded-2xl shadow-md text-left text-sm leading-relaxed whitespace-pre-wrap [overflow-wrap:anywhere] ${
                                                isOwnMessage
                                                    ? 'bg-teal-600 text-white rounded-br-sm'
                                                    : 'bg-slate-800 text-slate-100 border border-slate-700/80 rounded-bl-sm'
                                            }`}
                                        >
                                            {messageImages.length > 0 && (
                                                <div
                                                    className={`grid gap-2 ${
                                                        messageImages.length > 1 ? 'grid-cols-2' : 'grid-cols-1'
                                                    } ${message.text ? 'mb-2' : ''}`}
                                                >
                                                    {messageImages.map((imgSrc, idx) => (
                                                        <img
                                                            key={idx}
                                                            src={imgSrc}
                                                            alt={`Shared attachment ${idx + 1}`}
                                                            loading='lazy'
                                                            onClick={() => setLightboxImage(imgSrc)}
                                                            className='w-full max-w-[260px] sm:max-w-xs max-h-72 rounded-xl object-cover cursor-pointer hover:opacity-95 transition'
                                                        />
                                                    ))}
                                                </div>
                                            )}
                                            {message.text && <p>{message.text}</p>}
                                            {timeLabel && (
                                                <span
                                                    className={`block text-[10px] mt-1 text-right ${
                                                        isOwnMessage ? 'text-teal-100/80' : 'text-slate-400'
                                                    }`}
                                                >
                                                    {timeLabel}
                                                </span>
                                            )}
                                        </div>
                                    </div>
                                </div>
                            );
                        })
                    )}
                    <div ref={messagesEndRef} />
                </div>

                {errorMessage && (
                    <div className='shrink-0 mt-3 flex items-center justify-between gap-2 bg-red-950/70 border border-red-700/70 text-red-200 text-xs px-4 py-2 rounded-xl'>
                        <span>{errorMessage}</span>
                        <button
                            type='button'
                            onClick={() => setErrorMessage("")}
                            className='text-red-300 hover:text-white font-bold px-1'
                            aria-label='Dismiss error'
                        >
                            ×
                        </button>
                    </div>
                )}

                {pendingImages.length > 0 && (
                    <div className='shrink-0 mt-3 bg-slate-800/80 border border-slate-700 rounded-xl p-2.5'>
                        <div className='flex items-center justify-between text-[11px] text-slate-400 mb-2 px-1'>
                            <span>
                                {pendingImages.length} {pendingImages.length === 1 ? 'image' : 'images'} attached
                            </span>
                            <div className='flex items-center gap-3'>
                                <span className='font-mono'>
                                    Total: {formatBytes(pendingImages.reduce((sum, img) => sum + img.sizeBytes, 0))}
                                </span>
                                <button
                                    type='button'
                                    onClick={clearPendingImages}
                                    className='text-slate-300 hover:text-red-300 transition'
                                >
                                    Clear all
                                </button>
                            </div>
                        </div>
                        <div className='flex gap-2.5 overflow-x-auto pb-1'>
                            {pendingImages.map((img) => (
                                <div
                                    key={img.id}
                                    className='relative shrink-0 w-36 bg-slate-900/90 border border-slate-700 rounded-lg p-1.5 flex flex-col gap-1.5'
                                >
                                    <div className='relative'>
                                        <img
                                            src={img.dataUrl}
                                            alt={img.name}
                                            className='w-full h-20 rounded object-cover border border-slate-700/80'
                                        />
                                        <button
                                            type='button'
                                            onClick={() => removePendingImage(img.id)}
                                            className='absolute -top-1.5 -right-1.5 w-5 h-5 inline-flex items-center justify-center rounded-full bg-slate-800 border border-slate-600 hover:bg-red-600 text-white text-xs transition'
                                            aria-label={`Remove ${img.name}`}
                                        >
                                            ×
                                        </button>
                                    </div>
                                    <div className='flex items-center justify-between gap-1 text-[10px] text-slate-300 px-0.5'>
                                        <span className='font-mono truncate'>
                                            {img.width}×{img.height}
                                        </span>
                                        <span className='text-slate-400 shrink-0'>
                                            {formatBytes(img.sizeBytes)}
                                        </span>
                                    </div>
                                    <button
                                        type='button'
                                        onClick={() => setEditingImageId(img.id)}
                                        className='w-full py-1 rounded bg-slate-800 hover:bg-teal-600/80 border border-slate-700 text-[11px] font-medium text-slate-200 hover:text-white transition'
                                    >
                                        Edit / Resize
                                    </button>
                                </div>
                            ))}
                        </div>
                    </div>
                )}

                <form
                    onSubmit={handleSubmit}
                    onPaste={handlePaste}
                    className='new-message-form shrink-0 flex items-center gap-2 sm:gap-3 mt-3 sm:mt-4'
                >
                    <input
                        ref={fileInputRef}
                        type='file'
                        accept='image/*'
                        multiple
                        onChange={handleImageSelect}
                        className='hidden'
                    />
                    <button
                        type='button'
                        onClick={() => fileInputRef.current?.click()}
                        disabled={isCompressing || isSending}
                        title='Attach images (or paste with Ctrl/Cmd+V)'
                        aria-label='Attach images'
                        className='inline-flex items-center justify-center w-11 h-11 shrink-0 rounded-full bg-slate-800 border border-slate-700 text-slate-300 hover:text-white hover:bg-slate-700 disabled:opacity-40 disabled:cursor-not-allowed transition'
                    >
                        <svg className='w-5 h-5' fill='none' stroke='currentColor' viewBox='0 0 24 24' xmlns='http://www.w3.org/2000/svg'>
                            <path strokeLinecap='round' strokeLinejoin='round' strokeWidth='1.75' d='M4 16l4.586-4.586a2 2 0 012.828 0L16 16m-2-2l1.586-1.586a2 2 0 012.828 0L20 14m-6-6h.01M6 20h12a2 2 0 002-2V6a2 2 0 00-2-2H6a2 2 0 00-2 2v12a2 2 0 002 2z' />
                        </svg>
                    </button>
                    <input
                        type='text'
                        className='new-message-input flex-1 bg-slate-800 text-white placeholder-slate-400 border border-slate-700 rounded-full px-5 py-3 text-sm focus:outline-none focus:ring-2 focus:ring-teal-500 focus:border-transparent transition'
                        placeholder={isCompressing ? 'Compressing image(s)...' : 'Type a message or paste image(s)...'}
                        onChange={(e) => setNewMessage(e.target.value)}
                        onKeyDown={handleKeyDown}
                        value={newMessage}
                    />
                    <button
                        type='submit'
                        disabled={(!newMessage.trim() && pendingImages.length === 0) || isCompressing || isSending}
                        className='inline-flex items-center justify-center gap-2 px-6 py-3 text-sm font-semibold text-white bg-teal-600 rounded-full hover:bg-teal-500 active:scale-95 disabled:opacity-40 disabled:cursor-not-allowed disabled:hover:bg-teal-600 transition shadow-md'
                    >
                        <span>{isSending ? 'Sending...' : 'Send'}</span>
                        <svg className='w-4 h-4' viewBox='0 0 24 24' fill='none' xmlns='http://www.w3.org/2000/svg'>
                            <path
                                d='M10.3009 13.6949L20.102 3.89742M10.5795 14.1355L12.8019 18.5804C13.339 19.6545 13.6075 20.1916 13.9458 20.3356C14.2394 20.4606 14.575 20.4379 14.8492 20.2747C15.1651 20.0866 15.3591 19.5183 15.7472 18.3818L19.9463 6.08434C20.2845 5.09409 20.4535 4.59896 20.3378 4.27142C20.2371 3.98648 20.013 3.76234 19.7281 3.66167C19.4005 3.54595 18.9054 3.71502 17.9151 4.05315L5.61763 8.2523C4.48114 8.64037 3.91289 8.83441 3.72478 9.15032C3.56153 9.42447 3.53891 9.76007 3.66389 10.0536C3.80791 10.3919 4.34498 10.6605 5.41912 11.1975L9.86397 13.42C10.041 13.5085 10.1295 13.5527 10.2061 13.6118C10.2742 13.6643 10.3352 13.7253 10.3876 13.7933C10.4468 13.87 10.491 13.9585 10.5795 14.1355Z'
                                stroke='currentColor'
                                strokeWidth='1.75'
                                strokeLinecap='round'
                                strokeLinejoin='round'
                            />
                        </svg>
                    </button>
                </form>
            </div>

            {editingImageId && pendingImages.find((img) => img.id === editingImageId) && (
                <ImageResizeModal
                    imageItem={pendingImages.find((img) => img.id === editingImageId)}
                    onApply={handleApplyResize}
                    onClose={() => setEditingImageId(null)}
                />
            )}

            {lightboxImage && (
                <div
                    className='fixed inset-0 z-50 bg-black/80 backdrop-blur-sm flex items-center justify-center p-4'
                    onClick={() => setLightboxImage(null)}
                >
                    <div className='relative max-w-4xl max-h-[90vh]' onClick={(e) => e.stopPropagation()}>
                        <button
                            type='button'
                            onClick={() => setLightboxImage(null)}
                            className='absolute -top-3 -right-3 w-8 h-8 rounded-full bg-slate-800 border border-slate-600 text-white hover:bg-slate-700 flex items-center justify-center shadow-lg'
                            aria-label='Close image preview'
                        >
                            ×
                        </button>
                        <img
                            src={lightboxImage}
                            alt='Full size attachment'
                            className='max-w-full max-h-[85vh] rounded-xl object-contain shadow-2xl'
                        />
                    </div>
                </div>
            )}
        </div>
    );
}

export default Chat;