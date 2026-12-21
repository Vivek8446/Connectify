const DEFAULT_MAX_DIMENSION = 800;
const DEFAULT_QUALITY = 0.72;
const MIN_QUALITY = 0.35;
const MAX_RAW_FILE_BYTES = 10 * 1024 * 1024; // 10 MB pre-compression guard
const MAX_DATA_URL_LENGTH = 500_000; // Per-image safety cap under Firestore's 1 MB doc limit

/**
 * Resize, optionally crop, and compress an image File/Blob in the browser into a JPEG data URL
 * and return the compressed result along with dimensions and byte estimate.
 *
 * @param {File|Blob} file
 * @param {object} [options]
 * @param {number} [options.maxDimension]
 * @param {number} [options.quality]
 * @param {number} [options.maxDataUrlLength]
 * @param {boolean} [options.autoStepDownQuality]
 * @param {{ x: number, y: number, width: number, height: number }} [options.crop] Normalized 0..1 crop rectangle
 */
export async function compressImage(
    file,
    {
        maxDimension = DEFAULT_MAX_DIMENSION,
        quality = DEFAULT_QUALITY,
        maxDataUrlLength = MAX_DATA_URL_LENGTH,
        autoStepDownQuality = true,
        crop = { x: 0, y: 0, width: 1, height: 1 },
    } = {}
) {
    if (!file || !file.type?.startsWith("image/")) {
        throw new Error("Please select a valid image file.");
    }

    if (file.size > MAX_RAW_FILE_BYTES) {
        throw new Error("Image is too large (max 10 MB before compression).");
    }

    const objectUrl = URL.createObjectURL(file);

    try {
        const img = await loadImage(objectUrl);
        const normalizedCrop = normalizeCrop(crop);
        const sx = Math.round(normalizedCrop.x * img.width);
        const sy = Math.round(normalizedCrop.y * img.height);
        const sw = Math.max(1, Math.round(normalizedCrop.width * img.width));
        const sh = Math.max(1, Math.round(normalizedCrop.height * img.height));

        const { width, height } = fitDimensions(sw, sh, maxDimension);

        const canvas = document.createElement("canvas");
        canvas.width = width;
        canvas.height = height;

        const ctx = canvas.getContext("2d");
        if (!ctx) {
            throw new Error("Could not initialize image canvas.");
        }

        // Fill white background so transparent PNGs/WebPs don't turn black in JPEG
        ctx.fillStyle = "#ffffff";
        ctx.fillRect(0, 0, width, height);
        ctx.drawImage(img, sx, sy, sw, sh, 0, 0, width, height);

        let appliedQuality = quality;
        let dataUrl = canvas.toDataURL("image/jpeg", appliedQuality);

        if (autoStepDownQuality) {
            while (dataUrl.length > maxDataUrlLength && appliedQuality > MIN_QUALITY) {
                appliedQuality = Math.max(MIN_QUALITY, Number((appliedQuality - 0.1).toFixed(2)));
                dataUrl = canvas.toDataURL("image/jpeg", appliedQuality);
            }
        }

        if (dataUrl.length > maxDataUrlLength) {
            throw new Error("Compressed image is still too large for Firestore. Try reducing the size or quality.");
        }

        return {
            dataUrl,
            width,
            height,
            originalWidth: img.width,
            originalHeight: img.height,
            quality: appliedQuality,
            maxDimension,
            crop: normalizedCrop,
            sizeBytes: estimateDataUrlBytes(dataUrl),
        };
    } finally {
        URL.revokeObjectURL(objectUrl);
    }
}

export function estimateDataUrlBytes(dataUrl) {
    const base64Index = dataUrl.indexOf(",");
    if (base64Index === -1) return dataUrl.length;
    const base64Length = dataUrl.length - (base64Index + 1);
    return Math.round((base64Length * 3) / 4);
}

export function formatBytes(bytes) {
    if (bytes < 1024) return `${bytes} B`;
    return `${Math.round(bytes / 1024)} KB`;
}

function loadImage(src) {
    return new Promise((resolve, reject) => {
        const img = new Image();
        img.onload = () => resolve(img);
        img.onerror = () => reject(new Error("Failed to read the selected image."));
        img.src = src;
    });
}

function normalizeCrop(crop) {
    const x = Math.max(0, Math.min(0.95, Number(crop?.x ?? 0)));
    const y = Math.max(0, Math.min(0.95, Number(crop?.y ?? 0)));
    const width = Math.max(0.05, Math.min(1 - x, Number(crop?.width ?? 1)));
    const height = Math.max(0.05, Math.min(1 - y, Number(crop?.height ?? 1)));
    return { x, y, width, height };
}

function fitDimensions(width, height, maxDimension) {
    if (width <= maxDimension && height <= maxDimension) {
        return { width, height };
    }

    const scale = Math.min(maxDimension / width, maxDimension / height);
    return {
        width: Math.max(1, Math.round(width * scale)),
        height: Math.max(1, Math.round(height * scale)),
    };
}
