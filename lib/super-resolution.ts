'use client';

export type SuperResolutionProgress = {
  value: number;
  stage: string;
};

export type SuperResolutionResult = {
  blob: Blob;
  backend: 'WebGPU' | 'WASM';
  model: string;
  passes: 1 | 2;
};

type RawImageResult = {
  width: number;
  height: number;
  toCanvas: () => CanvasImageSource;
};

type Upscaler = ((image: HTMLCanvasElement) => Promise<RawImageResult | RawImageResult[]>) & {
  dispose?: () => Promise<void>;
};

const MODEL_ID = 'onnx-community/swin2SR-realworld-sr-x4-64-bsrgan-psnr-ONNX';
const MODEL_LABEL = 'Swin2SR real-world x4 (PSNR)';
const NATIVE_SCALE = 4;
const TILE_SIZE = 192;
const TILE_OVERLAP = 16;

let enginePromise: Promise<{ upscaler: Upscaler; backend: 'WebGPU' | 'WASM' }> | null = null;

function createCanvas(width: number, height: number) {
  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  return canvas;
}

function getContext(canvas: HTMLCanvasElement, readFrequently = false) {
  const context = canvas.getContext('2d', {
    alpha: true,
    willReadFrequently: readFrequently,
  });
  if (!context) throw new Error('The browser image engine could not start.');
  return context;
}

function canvasToBlob(canvas: HTMLCanvasElement) {
  return new Promise<Blob>((resolve, reject) => {
    canvas.toBlob((blob) => {
      if (blob) resolve(blob);
      else reject(new Error('The image could not be exported.'));
    }, 'image/png');
  });
}

function nextFrame() {
  return new Promise<void>((resolve) => requestAnimationFrame(() => resolve()));
}

async function loadEngine(
  onProgress: (progress: SuperResolutionProgress) => void,
  forceWasm = false,
) {
  if (enginePromise && !forceWasm) return enginePromise;
  if (forceWasm) enginePromise = null;

  enginePromise = (async () => {
    const { env, pipeline } = await import('@huggingface/transformers');
    env.allowLocalModels = false;
    env.allowRemoteModels = true;

    let reportedDownload = 0;
    const progressCallback = (event: { status?: string; file?: string; progress?: number }) => {
      const isModelFile = event.file?.includes('.onnx');
      if (event.status === 'progress' && isModelFile && typeof event.progress === 'number') {
        reportedDownload = Math.max(reportedDownload, Math.round(event.progress));
        onProgress({
          value: 7 + Math.round(reportedDownload * 0.2),
          stage: `Downloading super-resolution model · ${reportedDownload}%`,
        });
      } else if (reportedDownload === 0) {
        onProgress({ value: 6, stage: 'Preparing super-resolution model' });
      }
    };

    const supportsWebGpu = !forceWasm && typeof navigator !== 'undefined' && 'gpu' in navigator;

    if (supportsWebGpu) {
      try {
        const upscaler = (await pipeline('image-to-image', MODEL_ID, {
          device: 'webgpu',
          dtype: 'fp32',
          progress_callback: progressCallback,
        })) as unknown as Upscaler;
        return { upscaler, backend: 'WebGPU' as const };
      } catch {
        onProgress({ value: 8, stage: 'GPU could not start · switching to compatible engine' });
      }
    }

    const upscaler = (await pipeline('image-to-image', MODEL_ID, {
      device: 'wasm',
      dtype: 'fp32',
      progress_callback: progressCallback,
    })) as unknown as Upscaler;
    return { upscaler, backend: 'WASM' as const };
  })().catch((error) => {
    enginePromise = null;
    throw error;
  });

  return enginePromise;
}

function resizePrecisely(source: CanvasImageSource, sourceWidth: number, sourceHeight: number, width: number, height: number) {
  if (sourceWidth === width && sourceHeight === height) {
    if (source instanceof HTMLCanvasElement) return source;
    const exact = createCanvas(width, height);
    getContext(exact).drawImage(source, 0, 0);
    return exact;
  }

  let currentSource = source;
  let currentWidth = sourceWidth;
  let currentHeight = sourceHeight;

  // Work in restrained steps instead of asking Canvas for one very large interpolation.
  while (currentWidth * 2 < width || currentHeight * 2 < height) {
    const nextWidth = Math.min(width, currentWidth * 2);
    const nextHeight = Math.min(height, currentHeight * 2);
    const step = createCanvas(nextWidth, nextHeight);
    const stepContext = getContext(step);
    stepContext.imageSmoothingEnabled = true;
    stepContext.imageSmoothingQuality = 'high';
    stepContext.drawImage(currentSource, 0, 0, currentWidth, currentHeight, 0, 0, nextWidth, nextHeight);
    currentSource = step;
    currentWidth = nextWidth;
    currentHeight = nextHeight;
  }

  const output = createCanvas(width, height);
  const outputContext = getContext(output);
  outputContext.imageSmoothingEnabled = true;
  outputContext.imageSmoothingQuality = 'high';
  outputContext.drawImage(currentSource, 0, 0, currentWidth, currentHeight, 0, 0, width, height);
  return output;
}

async function nativeFourTimesPass(
  source: HTMLCanvasElement,
  upscaler: Upscaler,
  onProgress: (progress: SuperResolutionProgress) => void,
  progressStart: number,
  progressEnd: number,
  stageLabel: string,
) {
  const output = createCanvas(source.width * NATIVE_SCALE, source.height * NATIVE_SCALE);
  const outputContext = getContext(output);
  const columns = Math.ceil(source.width / TILE_SIZE);
  const rows = Math.ceil(source.height / TILE_SIZE);
  const totalTiles = columns * rows;
  let completedTiles = 0;

  for (let coreY = 0; coreY < source.height; coreY += TILE_SIZE) {
    for (let coreX = 0; coreX < source.width; coreX += TILE_SIZE) {
      const coreWidth = Math.min(TILE_SIZE, source.width - coreX);
      const coreHeight = Math.min(TILE_SIZE, source.height - coreY);
      const sourceX = Math.max(0, coreX - TILE_OVERLAP);
      const sourceY = Math.max(0, coreY - TILE_OVERLAP);
      const sourceRight = Math.min(source.width, coreX + coreWidth + TILE_OVERLAP);
      const sourceBottom = Math.min(source.height, coreY + coreHeight + TILE_OVERLAP);
      const tileWidth = sourceRight - sourceX;
      const tileHeight = sourceBottom - sourceY;

      const tile = createCanvas(tileWidth, tileHeight);
      const tileContext = getContext(tile);
      // Transparent pixels otherwise become black before the RGB model. White is a safer
      // neutral surround; the original alpha channel is restored after inference.
      tileContext.fillStyle = '#ffffff';
      tileContext.fillRect(0, 0, tileWidth, tileHeight);
      tileContext.drawImage(
        source,
        sourceX,
        sourceY,
        tileWidth,
        tileHeight,
        0,
        0,
        tileWidth,
        tileHeight,
      );

      const inferenceResult = await upscaler(tile);
      const enhanced = Array.isArray(inferenceResult) ? inferenceResult[0] : inferenceResult;
      if (!enhanced) throw new Error('The super-resolution model did not return an image.');

      const cropX = (coreX - sourceX) * NATIVE_SCALE;
      const cropY = (coreY - sourceY) * NATIVE_SCALE;
      const cropWidth = coreWidth * NATIVE_SCALE;
      const cropHeight = coreHeight * NATIVE_SCALE;
      outputContext.drawImage(
        enhanced.toCanvas(),
        cropX,
        cropY,
        cropWidth,
        cropHeight,
        coreX * NATIVE_SCALE,
        coreY * NATIVE_SCALE,
        cropWidth,
        cropHeight,
      );

      completedTiles += 1;
      onProgress({
        value: progressStart + Math.round((completedTiles / totalTiles) * (progressEnd - progressStart)),
        stage: `${stageLabel} · tile ${completedTiles}/${totalTiles}`,
      });
      await nextFrame();
    }
  }

  return output;
}

export async function runSuperResolution(
  source: Blob,
  targetWidth: number,
  targetHeight: number,
  onProgress: (progress: SuperResolutionProgress) => void,
): Promise<SuperResolutionResult> {
  onProgress({ value: 3, stage: 'Reading original pixels' });
  const bitmap = await createImageBitmap(source);
  const sourceCanvas = createCanvas(bitmap.width, bitmap.height);
  getContext(sourceCanvas).drawImage(bitmap, 0, 0);
  bitmap.close();

  let { upscaler, backend } = await loadEngine(onProgress);
  onProgress({ value: 29, stage: `Swin2SR is ready on ${backend}` });

  const requestedScale = Math.max(
    targetWidth / sourceCanvas.width,
    targetHeight / sourceCanvas.height,
  );
  const passes: 1 | 2 = requestedScale >= 16 ? 2 : 1;

  const reconstruct = async (activeUpscaler: Upscaler) => {
    let output = await nativeFourTimesPass(
      sourceCanvas,
      activeUpscaler,
      onProgress,
      30,
      passes === 2 ? 53 : 88,
      passes === 2 ? 'First AI reconstruction pass' : 'Reconstructing sharp details',
    );

    if (passes === 2) {
      onProgress({ value: 55, stage: 'Preparing the deep-resolution pass' });
      const firstPass = output;
      output = await nativeFourTimesPass(
        firstPass,
        activeUpscaler,
        onProgress,
        56,
        88,
        'Second AI reconstruction pass',
      );
      // Release the first pass backing store before the final export canvas is allocated.
      firstPass.width = 1;
      firstPass.height = 1;
    }

    return output;
  };

  let nativeOutput: HTMLCanvasElement;
  try {
    nativeOutput = await reconstruct(upscaler);
  } catch (error) {
    if (backend !== 'WebGPU') throw error;
    onProgress({ value: 12, stage: 'GPU inference failed · continuing on compatible engine' });
    await upscaler.dispose?.().catch(() => undefined);
    ({ upscaler, backend } = await loadEngine(onProgress, true));
    nativeOutput = await reconstruct(upscaler);
  }
  onProgress({ value: 91, stage: 'Locking the selected output size' });
  const exactOutput = resizePrecisely(
    nativeOutput,
    nativeOutput.width,
    nativeOutput.height,
    targetWidth,
    targetHeight,
  );

  // Preserve the source alpha channel exactly instead of letting the RGB model invent it.
  const exactContext = getContext(exactOutput);
  exactContext.globalCompositeOperation = 'destination-in';
  exactContext.drawImage(sourceCanvas, 0, 0, targetWidth, targetHeight);
  exactContext.globalCompositeOperation = 'source-over';

  onProgress({ value: 98, stage: 'Exporting lossless PNG' });
  return {
    blob: await canvasToBlob(exactOutput),
    backend,
    model: MODEL_LABEL,
    passes,
  };
}
