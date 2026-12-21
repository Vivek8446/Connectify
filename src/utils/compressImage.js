const DEFAULT_MAX_DIMENSION = 800;
const DEFAULT_QUALITY = 0.72;
const MIN_QUALITY = 0.35;
const MAX_RAW_FILE_BYTES = 10 * 1024 * 1024; // 10 MB pre-compression guard
const MAX_DATA_URL_LENGTH = 500_000; // Per-image safety cap under Firestore's 1 MB doc limit

/**
 * Resize and compress an image File/Blob in the browser into a JPEG data URL
 * and return the compressed result along with dimensions and byte estimate.
 */
export async function compressImage(
    file,
    {
        maxDimension = DEFAULT_MAX_DIMENSION,
        quality = DEFAULT_QUALITY,
        maxDataUrlLength = MAX_DATA_URL_LENGTH,
        autoStepDownQuality = true,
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
        const { width, height } = fitDimensions(img.width, img.height, maxDimension);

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
        ctx.drawImage(img, 0, 0, width, height);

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
