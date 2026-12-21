/* eslint-disable react/prop-types */
import { useEffect, useRef, useState } from 'react';
import { compressImage, formatBytes } from '../utils/compressImage';

const DIMENSION_PRESETS = [
    { label: 'Small (400px)', value: 400 },
    { label: 'Medium (800px)', value: 800 },
    { label: 'Large (1200px)', value: 1200 },
];

const ASPECT_PRESETS = [
    { label: 'Free', value: null },
    { label: '1:1', value: 1 },
    { label: '4:3', value: 4 / 3 },
    { label: '16:9', value: 16 / 9 },
];

const FULL_CROP = { x: 0, y: 0, width: 1, height: 1 };
const MIN_CROP_SIZE = 0.08;

function clamp(val, min, max) {
    return Math.max(min, Math.min(max, val));
}

function ImageResizeModal({ imageItem, onApply, onClose }) {
    const maxAllowedDimension = Math.max(
        400,
        Math.min(1600, Math.max(imageItem.originalWidth, imageItem.originalHeight))
    );

    const [activeTab, setActiveTab] = useState('crop');
    const [crop, setCrop] = useState(imageItem.crop || FULL_CROP);
    const [aspectRatio, setAspectRatio] = useState(null);
    const [maxDimension, setMaxDimension] = useState(
        Math.min(imageItem.maxDimension || 800, maxAllowedDimension)
    );
    const [quality, setQuality] = useState(imageItem.quality || 0.72);
    const [originalUrl, setOriginalUrl] = useState('');
    const [preview, setPreview] = useState({
        dataUrl: imageItem.dataUrl,
        width: imageItem.width,
        height: imageItem.height,
        sizeBytes: imageItem.sizeBytes,
    });
    const [isProcessing, setIsProcessing] = useState(false);
    const [resizeError, setResizeError] = useState('');

    const cropContainerRef = useRef(null);
    const dragStateRef = useRef(null);

    useEffect(() => {
        const url = URL.createObjectURL(imageItem.file);
        setOriginalUrl(url);
        return () => URL.revokeObjectURL(url);
    }, [imageItem.file]);

    useEffect(() => {
        let cancelled = false;
        setIsProcessing(true);
        setResizeError('');

        const timer = setTimeout(async () => {
            try {
                const result = await compressImage(imageItem.file, {
                    maxDimension,
                    quality,
                    crop,
                    autoStepDownQuality: false,
                });
                if (!cancelled) {
                    setPreview({
                        dataUrl: result.dataUrl,
                        width: result.width,
                        height: result.height,
                        sizeBytes: result.sizeBytes,
                    });
                }
            } catch (error) {
                if (!cancelled) {
                    setResizeError(error.message || 'Unable to process image with these settings.');
                }
            } finally {
                if (!cancelled) {
                    setIsProcessing(false);
                }
            }
        }, 80);

        return () => {
            cancelled = true;
            clearTimeout(timer);
        };
    }, [imageItem.file, maxDimension, quality, crop]);

    useEffect(() => {
        const handlePointerMove = (e) => {
            const drag = dragStateRef.current;
            const container = cropContainerRef.current;
            if (!drag || !container) return;

            const rect = container.getBoundingClientRect();
            if (!rect.width || !rect.height) return;

            const dx = (e.clientX - drag.startX) / rect.width;
            const dy = (e.clientY - drag.startY) / rect.height;
            const { startCrop, mode } = drag;

            if (mode === 'move') {
                setCrop({
                    ...startCrop,
                    x: clamp(startCrop.x + dx, 0, 1 - startCrop.width),
                    y: clamp(startCrop.y + dy, 0, 1 - startCrop.height),
                });
                return;
            }

            let left = startCrop.x;
            let top = startCrop.y;
            let right = startCrop.x + startCrop.width;
            let bottom = startCrop.y + startCrop.height;

            if (mode.includes('w')) left = clamp(startCrop.x + dx, 0, right - MIN_CROP_SIZE);
            if (mode.includes('e')) right = clamp(startCrop.x + startCrop.width + dx, left + MIN_CROP_SIZE, 1);
            if (mode.includes('n')) top = clamp(startCrop.y + dy, 0, bottom - MIN_CROP_SIZE);
            if (mode.includes('s')) bottom = clamp(startCrop.y + startCrop.height + dy, top + MIN_CROP_SIZE, 1);

            let width = right - left;
            let height = bottom - top;

            if (aspectRatio) {
                const imgAspect = imageItem.originalWidth / imageItem.originalHeight;
                const normalizedRatio = aspectRatio / imgAspect;
                const desiredHeight = width / normalizedRatio;

                if (mode.includes('n')) {
                    const newTop = bottom - desiredHeight;
                    if (newTop >= 0 && desiredHeight >= MIN_CROP_SIZE) {
                        top = newTop;
                        height = desiredHeight;
                    } else {
                        height = bottom - top;
                        width = height * normalizedRatio;
                        if (mode.includes('w')) left = right - width;
                    }
                } else {
                    if (top + desiredHeight <= 1 && desiredHeight >= MIN_CROP_SIZE) {
                        height = desiredHeight;
                    } else {
                        height = 1 - top;
                        width = height * normalizedRatio;
                        if (mode.includes('w')) left = right - width;
                    }
                }

                if (left < 0) {
                    left = 0;
                    width = right - left;
                    height = width / normalizedRatio;
                }
                if (left + width > 1) {
                    width = 1 - left;
                    height = width / normalizedRatio;
                }
            }

            setCrop({
                x: clamp(left, 0, 1 - MIN_CROP_SIZE),
                y: clamp(top, 0, 1 - MIN_CROP_SIZE),
                width: clamp(width, MIN_CROP_SIZE, 1 - clamp(left, 0, 1 - MIN_CROP_SIZE)),
                height: clamp(height, MIN_CROP_SIZE, 1 - clamp(top, 0, 1 - MIN_CROP_SIZE)),
            });
        };

        const handlePointerUp = () => {
            dragStateRef.current = null;
        };

        window.addEventListener('pointermove', handlePointerMove);
        window.addEventListener('pointerup', handlePointerUp);
        return () => {
            window.removeEventListener('pointermove', handlePointerMove);
            window.removeEventListener('pointerup', handlePointerUp);
        };
    }, [aspectRatio, imageItem.originalWidth, imageItem.originalHeight]);

    const startDrag = (e, mode) => {
        e.preventDefault();
        e.stopPropagation();
        dragStateRef.current = {
            mode,
            startX: e.clientX,
            startY: e.clientY,
            startCrop: crop,
        };
    };

    const handleAspectChange = (ratio) => {
        setAspectRatio(ratio);
        if (!ratio) return;

        const imgAspect = imageItem.originalWidth / imageItem.originalHeight;
        const normalizedRatio = ratio / imgAspect;
        let width = crop.width;
        let height = width / normalizedRatio;

        if (height > 1) {
            height = 1;
            width = height * normalizedRatio;
        }
        if (width > 1) {
            width = 1;
            height = width / normalizedRatio;
        }

        const x = clamp(crop.x + (crop.width - width) / 2, 0, 1 - width);
        const y = clamp(crop.y + (crop.height - height) / 2, 0, 1 - height);
        setCrop({ x, y, width, height });
    };

    const handleSave = () => {
        if (resizeError || isProcessing) return;
        onApply(imageItem.id, {
            ...preview,
            maxDimension,
            quality,
            crop,
        });
    };

    const isCropped =
        crop.x > 0.005 || crop.y > 0.005 || crop.width < 0.995 || crop.height < 0.995;

    return (
        <div
            className='fixed inset-0 z-50 bg-black/80 backdrop-blur-sm flex items-center justify-center p-4'
            onClick={onClose}
        >
            <div
                className='w-full max-w-xl bg-slate-900 border border-slate-700 rounded-2xl shadow-2xl p-5 text-white flex flex-col gap-4 max-h-[92vh] overflow-y-auto'
                onClick={(e) => e.stopPropagation()}
            >
                <div className='flex items-center justify-between border-b border-slate-800 pb-3'>
                    <div className='min-w-0'>
                        <h2 className='text-base font-semibold text-teal-400'>Crop & Resize Image</h2>
                        <p className='text-xs text-slate-400 truncate'>
                            {imageItem.name} (Original: {imageItem.originalWidth}×{imageItem.originalHeight}px)
                        </p>
                    </div>
                    <button
                        type='button'
                        onClick={onClose}
                        className='w-8 h-8 rounded-full bg-slate-800 hover:bg-slate-700 text-slate-300 hover:text-white flex items-center justify-center'
                        aria-label='Close image editor'
                    >
                        ×
                    </button>
                </div>

                <div className='flex items-center gap-2 bg-slate-950/70 p-1 rounded-xl border border-slate-800'>
                    <button
                        type='button'
                        onClick={() => setActiveTab('crop')}
                        className={`flex-1 py-1.5 rounded-lg text-xs font-medium transition ${
                            activeTab === 'crop'
                                ? 'bg-teal-600 text-white shadow'
                                : 'text-slate-300 hover:text-white'
                        }`}
                    >
                        Crop
                    </button>
                    <button
                        type='button'
                        onClick={() => setActiveTab('resize')}
                        className={`flex-1 py-1.5 rounded-lg text-xs font-medium transition ${
                            activeTab === 'resize'
                                ? 'bg-teal-600 text-white shadow'
                                : 'text-slate-300 hover:text-white'
                        }`}
                    >
                        Resize & Quality
                    </button>
                </div>

                {activeTab === 'crop' ? (
                    <div className='flex flex-col gap-3'>
                        <div className='bg-slate-950/80 border border-slate-800 rounded-xl p-3 flex items-center justify-center min-h-[220px] max-h-[300px] overflow-hidden'>
                            {originalUrl && (
                                <div
                                    ref={cropContainerRef}
                                    className='relative inline-block select-none touch-none'
                                >
                                    <img
                                        src={originalUrl}
                                        alt='Crop source'
                                        draggable={false}
                                        className='max-h-[260px] max-w-full block rounded'
                                    />
                                    <div className='absolute inset-0 bg-black/55 pointer-events-none' />
                                    <div
                                        onPointerDown={(e) => startDrag(e, 'move')}
                                        style={{
                                            left: `${crop.x * 100}%`,
                                            top: `${crop.y * 100}%`,
                                            width: `${crop.width * 100}%`,
                                            height: `${crop.height * 100}%`,
                                            boxShadow: '0 0 0 9999px rgba(0, 0, 0, 0.45)',
                                        }}
                                        className='absolute border-2 border-teal-400 cursor-move bg-transparent'
                                    >
                                        <span
                                            onPointerDown={(e) => startDrag(e, 'nw')}
                                            className='absolute -top-1.5 -left-1.5 w-3.5 h-3.5 bg-teal-400 border border-slate-900 rounded-sm cursor-nwse-resize'
                                        />
                                        <span
                                            onPointerDown={(e) => startDrag(e, 'ne')}
                                            className='absolute -top-1.5 -right-1.5 w-3.5 h-3.5 bg-teal-400 border border-slate-900 rounded-sm cursor-nesw-resize'
                                        />
                                        <span
                                            onPointerDown={(e) => startDrag(e, 'sw')}
                                            className='absolute -bottom-1.5 -left-1.5 w-3.5 h-3.5 bg-teal-400 border border-slate-900 rounded-sm cursor-nesw-resize'
                                        />
                                        <span
                                            onPointerDown={(e) => startDrag(e, 'se')}
                                            className='absolute -bottom-1.5 -right-1.5 w-3.5 h-3.5 bg-teal-400 border border-slate-900 rounded-sm cursor-nwse-resize'
                                        />
                                    </div>
                                </div>
                            )}
                        </div>

                        <div className='flex flex-wrap items-center justify-between gap-2'>
                            <div className='flex flex-wrap gap-1.5'>
                                {ASPECT_PRESETS.map((preset) => (
                                    <button
                                        key={preset.label}
                                        type='button'
                                        onClick={() => handleAspectChange(preset.value)}
                                        className={`px-3 py-1 rounded-full text-xs font-medium border transition ${
                                            aspectRatio === preset.value
                                                ? 'bg-teal-600 border-teal-500 text-white'
                                                : 'bg-slate-800 border-slate-700 text-slate-300 hover:bg-slate-700'
                                        }`}
                                    >
                                        {preset.label}
                                    </button>
                                ))}
                            </div>
                            {isCropped && (
                                <button
                                    type='button'
                                    onClick={() => {
                                        setAspectRatio(null);
                                        setCrop(FULL_CROP);
                                    }}
                                    className='text-xs text-slate-300 hover:text-teal-300 underline'
                                >
                                    Reset crop
                                </button>
                            )}
                        </div>
                    </div>
                ) : (
                    <div className='flex flex-col gap-3'>
                        <div className='bg-slate-950/70 border border-slate-800 rounded-xl p-3 flex flex-col items-center justify-center min-h-[200px] max-h-[260px]'>
                            <img
                                src={preview.dataUrl}
                                alt='Resize preview'
                                className='max-h-[220px] max-w-full rounded-lg object-contain'
                            />
                        </div>

                        <div className='flex flex-wrap gap-2'>
                            {DIMENSION_PRESETS.filter((p) => p.value <= maxAllowedDimension).map((preset) => (
                                <button
                                    key={preset.value}
                                    type='button'
                                    onClick={() => setMaxDimension(preset.value)}
                                    className={`px-3 py-1.5 rounded-full text-xs font-medium border transition ${
                                        maxDimension === preset.value
                                            ? 'bg-teal-600 border-teal-500 text-white'
                                            : 'bg-slate-800 border-slate-700 text-slate-300 hover:bg-slate-700'
                                    }`}
                                >
                                    {preset.label}
                                </button>
                            ))}
                        </div>

                        <div className='space-y-3'>
                            <div>
                                <div className='flex justify-between text-xs text-slate-300 mb-1'>
                                    <label htmlFor='resize-dimension'>Max Dimension</label>
                                    <span className='font-mono text-teal-300'>{maxDimension}px</span>
                                </div>
                                <input
                                    id='resize-dimension'
                                    type='range'
                                    min={200}
                                    max={maxAllowedDimension}
                                    step={20}
                                    value={maxDimension}
                                    onChange={(e) => setMaxDimension(Number(e.target.value))}
                                    className='w-full accent-teal-500 cursor-pointer'
                                />
                            </div>

                            <div>
                                <div className='flex justify-between text-xs text-slate-300 mb-1'>
                                    <label htmlFor='resize-quality'>Compression Quality</label>
                                    <span className='font-mono text-teal-300'>{Math.round(quality * 100)}%</span>
                                </div>
                                <input
                                    id='resize-quality'
                                    type='range'
                                    min={0.35}
                                    max={0.95}
                                    step={0.05}
                                    value={quality}
                                    onChange={(e) => setQuality(Number(e.target.value))}
                                    className='w-full accent-teal-500 cursor-pointer'
                                />
                            </div>
                        </div>
                    </div>
                )}

                <div className='flex items-center justify-between text-xs text-slate-300 font-mono bg-slate-950/60 border border-slate-800 rounded-lg px-3 py-2'>
                    <span>Output: {preview.width}×{preview.height}px</span>
                    <span>{isProcessing ? 'Updating...' : formatBytes(preview.sizeBytes)}</span>
                </div>

                {resizeError && (
                    <p className='text-xs text-red-300 bg-red-950/60 border border-red-700/70 rounded-lg px-3 py-2'>
                        {resizeError}
                    </p>
                )}

                <div className='flex items-center justify-end gap-2 pt-2 border-t border-slate-800'>
                    <button
                        type='button'
                        onClick={onClose}
                        className='px-4 py-2 rounded-full text-xs font-medium bg-slate-800 hover:bg-slate-700 text-slate-200 transition'
                    >
                        Cancel
                    </button>
                    <button
                        type='button'
                        onClick={handleSave}
                        disabled={Boolean(resizeError) || isProcessing}
                        className='px-5 py-2 rounded-full text-xs font-semibold bg-teal-600 hover:bg-teal-500 text-white disabled:opacity-40 disabled:cursor-not-allowed transition'
                    >
                        Apply Changes
                    </button>
                </div>
            </div>
        </div>
    );
}

export default ImageResizeModal;
