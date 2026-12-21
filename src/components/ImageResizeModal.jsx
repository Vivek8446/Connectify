/* eslint-disable react/prop-types */
import { useEffect, useState } from 'react';
import { compressImage, formatBytes } from '../utils/compressImage';

const DIMENSION_PRESETS = [
    { label: 'Small (400px)', value: 400 },
    { label: 'Medium (800px)', value: 800 },
    { label: 'Large (1200px)', value: 1200 },
];

function ImageResizeModal({ imageItem, onApply, onClose }) {
    const maxAllowedDimension = Math.max(
        400,
        Math.min(1600, Math.max(imageItem.originalWidth, imageItem.originalHeight))
    );

    const [maxDimension, setMaxDimension] = useState(
        Math.min(imageItem.maxDimension || 800, maxAllowedDimension)
    );
    const [quality, setQuality] = useState(imageItem.quality || 0.72);
    const [preview, setPreview] = useState({
        dataUrl: imageItem.dataUrl,
        width: imageItem.width,
        height: imageItem.height,
        sizeBytes: imageItem.sizeBytes,
    });
    const [isProcessing, setIsProcessing] = useState(false);
    const [resizeError, setResizeError] = useState('');

    useEffect(() => {
        let cancelled = false;
        setIsProcessing(true);
        setResizeError('');

        const timer = setTimeout(async () => {
            try {
                const result = await compressImage(imageItem.file, {
                    maxDimension,
                    quality,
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
                    setResizeError(error.message || 'Unable to resize image with these settings.');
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
    }, [imageItem.file, maxDimension, quality]);

    const handleSave = () => {
        if (resizeError || isProcessing) return;
        onApply(imageItem.id, {
            ...preview,
            maxDimension,
            quality,
        });
    };

    return (
        <div
            className='fixed inset-0 z-50 bg-black/80 backdrop-blur-sm flex items-center justify-center p-4'
            onClick={onClose}
        >
            <div
                className='w-full max-w-lg bg-slate-900 border border-slate-700 rounded-2xl shadow-2xl p-5 text-white flex flex-col gap-4'
                onClick={(e) => e.stopPropagation()}
            >
                <div className='flex items-center justify-between border-b border-slate-800 pb-3'>
                    <div className='min-w-0'>
                        <h2 className='text-base font-semibold text-teal-400'>Edit & Resize Image</h2>
                        <p className='text-xs text-slate-400 truncate'>
                            {imageItem.name} (Original: {imageItem.originalWidth}×{imageItem.originalHeight}px)
                        </p>
                    </div>
                    <button
                        type='button'
                        onClick={onClose}
                        className='w-8 h-8 rounded-full bg-slate-800 hover:bg-slate-700 text-slate-300 hover:text-white flex items-center justify-center'
                        aria-label='Close resize editor'
                    >
                        ×
                    </button>
                </div>

                <div className='bg-slate-950/70 border border-slate-800 rounded-xl p-3 flex flex-col items-center justify-center min-h-[200px] max-h-[280px]'>
                    <img
                        src={preview.dataUrl}
                        alt='Resize preview'
                        className='max-h-[220px] max-w-full rounded-lg object-contain'
                    />
                    <div className='mt-2 flex items-center gap-3 text-xs text-slate-300 font-mono'>
                        <span>{preview.width}×{preview.height}px</span>
                        <span>•</span>
                        <span>{isProcessing ? 'Updating...' : formatBytes(preview.sizeBytes)}</span>
                    </div>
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
                        Apply Resize
                    </button>
                </div>
            </div>
        </div>
    );
}

export default ImageResizeModal;
