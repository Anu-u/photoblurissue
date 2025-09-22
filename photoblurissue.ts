const maxBytes = 35 * 1024;
logger.info(`Mime format received and converted :: ${fieldValue?.media_type} :: ${format}. MimeType : ${mimeType}`);
const inputBuffer = Buffer.from( adstringoLookup?.InputFiles || "", "base64" );
const originalMeta = await sharp(inputBuffer).metadata();
logger.info(`The original image meta :: ${JSON.stringify(originalMeta)}`);
logger.info(`Calling convertHeicIfNeeded for field ${field}`);
const { buffer: convertedBuffer } = await convertHeicIfNeeded( inputBuffer,mimeType,format,field,logger );
const meta = await sharp(convertedBuffer).metadata();
logger.info(`The converted image meta :: ${JSON.stringify(meta)}`);
let pipeline = sharp(convertedBuffer);
let isSmallImage;
if (meta.size) {
    isSmallImage = meta.size < 46000; //If the size is less than 45 KB, do not compress
} else if (meta.width && meta.height) {
    isSmallImage = meta.width < 1600 && meta.height < 1600; //or if the image dimensions is less than 1600, do not compress
} else {
    logger.error(`Error in adStringo API for field ${field}: meta of the Image is not found`);
    throw new Error(`Meta of the Image not found for field ${field}`);
}
let resizedBuffer;

if (isSmallImage) {
    logger.info(`Image is small (${meta.size} bytes :: ${meta.width}x${meta.height}). Skipping resizing logic entirely for the field ${field}.`);
    resizedBuffer = inputBuffer; // Skip resizing, use original buffer
} else {
    const maxDims = 1500; // cap for large images
    logger.info(`Image is large (${meta.width}x${meta.height}). Applying maxDims = ${maxDims} for the field ${field}.`,);

    if (meta.width > maxDims || meta.height > maxDims) {
        pipeline = pipeline.resize({
        width: meta.width > meta.height ? maxDims : undefined,
        height: meta.height >= meta.width ? maxDims : undefined,
    });
    resizedBuffer = await pipeline.toBuffer();
    } else {
        // If within maxDims but not small image, still pass through pipeline without resizing
        resizedBuffer = await pipeline.toBuffer();
    }
}
const outBuffer = await compressAndResizeImageToTarget(resizedBuffer,format,maxBytes,logger,field);

export const compressImageQualityToTarget = async function (
  inputBuffer,
  format,
  maxBytes,
  logger,
  field,
) {
  logger.info(`Calling the compressToTarget for the field :: ${field}`);
  try {
    let minQ = 10,
      maxQ = 90,
      bestBuffer: Buffer | null = null;

    while (minQ <= maxQ) {
      const q = Math.floor((minQ + maxQ) / 2);
      const buf = await sharp(inputBuffer)
        .toFormat(format, { quality: q })
        .toBuffer();

      if (buf.length <= maxBytes) {
        // Under target: keep this as best, try increasing quality
        bestBuffer = buf;
        minQ = q + 1;
      } else {
        // Over target: lower quality
        maxQ = q - 1;
      }
    }
    logger.info(`The compressToTarget for the field :: ${field} is done`);
    // If we never got under maxBytes, bestBuffer might be null—just return lowest-quality result
    return (
      bestBuffer ||
      (await sharp(inputBuffer).toFormat(format, { quality: minQ }).toBuffer())
    );
  } catch (error) {
    logger.error(
      `Failed to compress the Image to the Targeted Size: ${maxBytes} :: for the field ${field}:: ${error.message || error}`,
    );
    throw new Error(
      `Failed to compress the Image to the Targeted Size: ${maxBytes} for the field ${field}.`,
    );
  }
};

export const compressAndResizeImageToTarget = async function (
  inputBuffer,
  format,
  maxBytes,
  logger,
  field,
) {
  logger.info(`Calling compressAndResizeToTarget for field :: ${field}`);
  try {
    let width, height;
    let currentBuffer = inputBuffer;
    let meta = await sharp(currentBuffer).metadata();
    width = meta.width;
    height = meta.height;
    logger.info(
      `Converted Meta for the field ${field} is ${JSON.stringify(meta)}`,
    );

    while (true) {
      //Trying to compress the image quality without resizing and convert the image format
      const compressedBuffer = await compressImageQualityToTarget(
        currentBuffer,
        format,
        maxBytes,
        logger,
        field,
      );

      if (compressedBuffer.length <= maxBytes) {
        logger.info(
          `Successfully compressed under target size: ${compressedBuffer.length} bytes for the field ${field}`,
        );
        return compressedBuffer;
      }

      // Reduce dimensions by 10% if still too big
      width = Math.floor(width * 0.9);
      height = Math.floor(height * 0.9);

      logger.warn(
        `Image (${compressedBuffer.length} bytes) still over target ${maxBytes} . Resizing to ${width}x${height} for the field ${field}`,
      );

      currentBuffer = await sharp(currentBuffer)
        .resize(width, height)
        .toBuffer();

      // Prevent infinite loop: stop if image is tiny
      if (width < 500 || height < 500) {
        logger.warn(
          `Minimum dimensions reached (${500}x${500}). Returning current compressed image for the field ${field}.`,
        );
        return compressedBuffer;
      }
    }
  } catch (error) {
    logger.error(
      `Failed to compress and resize to target for the field ${field} :: ${error.message || error}`,
    );
    throw new Error(
      `Failed to Compress Resize and Convert the Image to the Targeted Size: ${maxBytes} for the field ${field}.`,
    );
  }
};

export const convertHeicIfNeeded = async function (
  inputBuffer,
  mimeType,
  format,
  field,
  logger,
) {
  logger.info(
    `Received mimeType ${mimeType}, format ${format}, field ${field}`,
  );
  try {
    if (mimeType === "image/heic" || mimeType === "image/heif") {
      logger.info(`Converting HEIC/HEIF image to JPEG field ${field}`);
      const outputBuffer = await heicConvert({
        buffer: inputBuffer,
        format: "JPEG",
        quality: 1,
      });
      const convertedBuffer = Buffer.from(outputBuffer);
      return { buffer: convertedBuffer };
    }
    if (format === "jpg") {
      logger.info(`Converting ${mimeType} image to ${format} field ${field}`);
      const convertedBuffer = await sharp(inputBuffer)
        .toFormat(format, { quality: 1 })
        .toBuffer();
      return { buffer: convertedBuffer };
    }
    // Otherwise return original buffer
    return { buffer: inputBuffer };
  } catch (error) {
    logger.error(
      `Failed to convert HEIC image: field ${field} : ${error.message}`,
    );
    throw error;
  }
};
