'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import {
  ArrowDownToLine,
  ArrowLeftRight,
  Check,
  CheckCircle2,
  ImageIcon,
  Info,
  LoaderCircle,
  RotateCcw,
  ScanLine,
  Sparkles,
  TriangleAlert,
  UploadCloud,
  WandSparkles,
  X,
  Zap,
} from 'lucide-react';

import { Button } from '@/components/ui/button';
import {
  Dialog,
  DialogClose,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';
import {
  Progress,
  ProgressIndicator,
  ProgressLabel,
  ProgressTrack,
} from '@/components/ui/progress';
import { runSuperResolution } from '@/lib/super-resolution';

type ImageInfo = {
  file: File;
  url: string;
  width: number;
  height: number;
};

type ResultInfo = {
  blob: Blob;
  url: string;
  width: number;
  height: number;
  model: string;
  backend: 'WebGPU' | 'WASM';
  duration: number;
  scale: UpscaleScale;
  passes: 1 | 2;
};

type UpscaleScale = 2 | 4 | 8 | 16 | 32;

type ScaleNotice = {
  requestedScale: UpscaleScale;
  imageWidth: number;
  imageHeight: number;
  safeScale?: UpscaleScale;
};

const MAX_FILE_SIZE = 10 * 1024 * 1024;
const MAX_OUTPUT_PIXELS = 64_000_000;
const MAX_OUTPUT_DIMENSION = 8192;
const SCALE_OPTIONS: readonly UpscaleScale[] = [2, 4, 8, 16, 32];
const ACCEPTED_TYPES = ['image/jpeg', 'image/png', 'image/webp'];

function isScaleSupported(image: Pick<ImageInfo, 'width' | 'height'>, scale: UpscaleScale) {
  const width = image.width * scale;
  const height = image.height * scale;
  return (
    width <= MAX_OUTPUT_DIMENSION &&
    height <= MAX_OUTPUT_DIMENSION &&
    width * height <= MAX_OUTPUT_PIXELS
  );
}

function getLargestSupportedScale(image: Pick<ImageInfo, 'width' | 'height'>) {
  return [...SCALE_OPTIONS].reverse().find((value) => isScaleSupported(image, value));
}

function getApproximateSquareSourceLimit(scale: UpscaleScale) {
  return Math.floor(
    Math.min(
      MAX_OUTPUT_DIMENSION / scale,
      Math.sqrt(MAX_OUTPUT_PIXELS) / scale,
    ),
  );
}

function formatMegapixels(width: number, height: number) {
  return `${((width * height) / 1_000_000).toFixed(1)} MP`;
}

function formatBytes(bytes: number) {
  if (bytes < 1024 * 1024) return `${Math.round(bytes / 1024)} KB`;
  return `${(bytes / 1024 / 1024).toFixed(1)} MB`;
}

function loadDimensions(url: string) {
  return new Promise<{ width: number; height: number }>((resolve, reject) => {
    const preview = new Image();
    preview.onload = () => resolve({ width: preview.naturalWidth, height: preview.naturalHeight });
    preview.onerror = () => reject(new Error('The image could not be read.'));
    preview.src = url;
  });
}

export default function Home() {
  const inputRef = useRef<HTMLInputElement>(null);
  const [image, setImage] = useState<ImageInfo | null>(null);
  const [result, setResult] = useState<ResultInfo | null>(null);
  const [scale, setScale] = useState<UpscaleScale>(4);
  const [compare, setCompare] = useState(50);
  const [dragging, setDragging] = useState(false);
  const [error, setError] = useState('');
  const [progress, setProgress] = useState(0);
  const [stage, setStage] = useState('');
  const [isProcessing, setIsProcessing] = useState(false);
  const [showInfo, setShowInfo] = useState(false);
  const [scaleNotice, setScaleNotice] = useState<ScaleNotice | null>(null);

  useEffect(() => {
    return () => {
      if (image) URL.revokeObjectURL(image.url);
    };
  }, [image]);

  useEffect(() => {
    return () => {
      if (result) URL.revokeObjectURL(result.url);
    };
  }, [result]);

  const loadFile = useCallback((file?: File) => {
    setError('');
    if (!file) return;
    if (!ACCEPTED_TYPES.includes(file.type)) {
      setError('Choose a JPG, PNG, or WebP image.');
      return;
    }
    if (file.size > MAX_FILE_SIZE) {
      setError('The image must be no larger than 10 MB.');
      return;
    }

    const url = URL.createObjectURL(file);
    const preview = new Image();
    preview.onload = () => {
      const nextImage = {
        file,
        url,
        width: preview.naturalWidth,
        height: preview.naturalHeight,
      };
      setImage((previous) => {
        if (previous) URL.revokeObjectURL(previous.url);
        return nextImage;
      });
      if (!isScaleSupported(nextImage, scale)) {
        const safeScale = getLargestSupportedScale(nextImage);
        if (scale >= 16) {
          setScaleNotice({
            requestedScale: scale,
            imageWidth: nextImage.width,
            imageHeight: nextImage.height,
            safeScale,
          });
        }
        setScale(safeScale || 2);
      }
      setResult((previous) => {
        if (previous) URL.revokeObjectURL(previous.url);
        return null;
      });
    };
    preview.onerror = () => {
      URL.revokeObjectURL(url);
      setError('The image could not be read. Try another file.');
    };
    preview.src = url;
  }, [scale]);

  const selectScale = (nextScale: UpscaleScale) => {
    if (image && !isScaleSupported(image, nextScale)) {
      setScaleNotice({
        requestedScale: nextScale,
        imageWidth: image.width,
        imageHeight: image.height,
        safeScale: getLargestSupportedScale(image),
      });
      return;
    }

    setScaleNotice(null);
    if (nextScale === scale) return;
    setScale(nextScale);
    setProgress(0);
    setStage('');
    setResult((previous) => {
      if (previous) URL.revokeObjectURL(previous.url);
      return null;
    });
  };

  const clearAll = () => {
    setImage(null);
    setResult(null);
    setError('');
    setProgress(0);
    setCompare(50);
    setScaleNotice(null);
    if (inputRef.current) inputRef.current.value = '';
  };

  const processImage = async () => {
    if (!image || isProcessing) return;
    const targetWidth = image.width * scale;
    const targetHeight = image.height * scale;
    if (!isScaleSupported(image, scale)) {
      setScaleNotice({
        requestedScale: scale,
        imageWidth: image.width,
        imageHeight: image.height,
        safeScale: getLargestSupportedScale(image),
      });
      return;
    }

    const startedAt = performance.now();
    setIsProcessing(true);
    setError('');
    setResult((previous) => {
      if (previous) URL.revokeObjectURL(previous.url);
      return null;
    });
    setProgress(10);
    setStage('Reading the original structure');

    try {
      const enhanced = await runSuperResolution(
        image.file,
        targetWidth,
        targetHeight,
        ({ value, stage: nextStage }) => {
          setProgress(value);
          setStage(nextStage);
        },
      );

      const url = URL.createObjectURL(enhanced.blob);
      const dimensions = await loadDimensions(url);
      setProgress(100);
      setStage('Complete');
      setResult({
        blob: enhanced.blob,
        url,
        width: dimensions.width,
        height: dimensions.height,
        model: enhanced.model,
        backend: enhanced.backend,
        duration: (performance.now() - startedAt) / 1000,
        scale,
        passes: enhanced.passes,
      });
    } catch (processingError) {
      setProgress(0);
      setStage('');
      setError(
        processingError instanceof Error
          ? processingError.message
          : 'An error occurred while processing the image.',
      );
    } finally {
      setIsProcessing(false);
    }
  };

  const downloadResult = () => {
    if (!result || !image) return;
    const cleanName = image.file.name.replace(/\.[^.]+$/, '');
    const link = document.createElement('a');
    link.href = result.url;
    link.download = `${cleanName}-pixelvaerk-${result.scale}x.png`;
    link.click();
  };

  return (
    <main className="min-h-screen bg-background text-foreground">
      <header className="sticky top-0 z-30 border-b border-white/8 bg-background/88 backdrop-blur-xl">
        <div className="mx-auto flex h-16 max-w-[1480px] items-center justify-between px-4 sm:px-7">
          <div className="flex items-center gap-3">
            <div className="grid size-9 place-items-center rounded-lg border border-accent/30 bg-accent/10 text-accent shadow-[0_0_24px_rgb(184_255_61/10%)]">
              <ScanLine className="size-[18px]" />
            </div>
            <div>
              <p className="text-[15px] font-bold tracking-[-0.02em]">PIXELVÆRK</p>
              <p className="font-mono text-[9px] uppercase tracking-[0.2em] text-muted-foreground">Detail engine</p>
            </div>
          </div>

          <div className="flex items-center gap-2">
            <span className="hidden items-center gap-2 rounded-full border border-white/8 bg-white/[0.035] px-3 py-1.5 text-xs text-muted-foreground sm:flex">
              <span className="size-1.5 rounded-full bg-accent shadow-[0_0_9px_rgb(184_255_61/70%)]" />
              True SR · local processing
            </span>
            <Button
              variant="ghost"
              size="sm"
              onClick={() => setShowInfo(true)}
              className="h-9 rounded-lg px-3 text-xs text-muted-foreground hover:bg-white/5 hover:text-white"
            >
              <Info className="size-3.5" />
              How it works
            </Button>
          </div>
        </div>
      </header>

      <div className="mx-auto grid max-w-[1480px] grid-cols-1 gap-5 px-4 py-5 sm:px-7 lg:grid-cols-[310px_minmax(0,1fr)] lg:py-7">
        <aside className="order-2 flex flex-col gap-4 lg:order-1">
          <section className="panel p-4">
            <div className="mb-4 flex items-start justify-between gap-4">
              <div>
                <p className="eyebrow">01 / Motor</p>
                <h2 className="mt-1 text-sm font-semibold">True super-resolution</h2>
              </div>
              <Sparkles className="mt-0.5 size-4 text-accent" />
            </div>

            <div className="method-card method-card-active min-h-0 w-full items-start p-4 text-left">
              <div className="flex items-center gap-2">
                <Sparkles className="size-4" />
                <span>Swin2SR real-world</span>
              </div>
              <small className="mt-1">Non-generative · PSNR-focused · native 4×</small>
            </div>
            <p className="mt-3 text-[11px] leading-relaxed text-muted-foreground/75">
              The model reconstructs resolution from the existing pixels. No prompt, no new composition, and no OpenRouter image generator.
            </p>
          </section>

          <section className="panel p-4">
            <div className="mb-4">
              <p className="eyebrow">02 / Output</p>
              <h2 className="mt-1 text-sm font-semibold">Resolution</h2>
            </div>

            <div className="grid grid-cols-3 gap-2">
              {SCALE_OPTIONS.map((value) => {
                const supported = !image || isScaleSupported(image, value);
                return (
                  <button
                    key={value}
                    type="button"
                    disabled={isProcessing}
                    title={
                      supported
                        ? `${value}× on each axis`
                        : `Needs a smaller source — click for details`
                    }
                    onClick={() => selectScale(value)}
                    className={`rounded-lg border px-3 py-3 text-left transition disabled:cursor-not-allowed disabled:opacity-30 ${
                      scale === value
                        ? 'border-accent/60 bg-accent/10 text-white'
                        : !supported
                          ? 'border-amber-300/25 bg-amber-300/[0.035] text-amber-100/75 hover:border-amber-300/45 hover:bg-amber-300/[0.06]'
                        : 'border-white/8 bg-black/10 text-muted-foreground hover:border-white/15'
                    }`}
                  >
                    <span className="block text-lg font-semibold">{value}×</span>
                    <span className="font-mono text-[8px] uppercase tracking-wider">
                      {supported ? `${value * value}× pixels` : 'Check size'}
                    </span>
                  </button>
                );
              })}
            </div>

            <p className="mt-3 text-[10px] leading-relaxed text-muted-foreground/65">
              16× and 32× are intended for small originals. If an output would exceed 8192 px or 64 MP, select it to see the exact limit.
            </p>

            <div className="mt-5 border-t border-white/8 pt-4">
              <div className="flex items-start gap-3">
                <CheckCircle2 className="mt-0.5 size-4 shrink-0 text-accent" />
                <p className="text-[11px] leading-relaxed text-muted-foreground/75">
                  Sharpness comes from the trained SR model in full FP32 precision — not from an artificial sharpening filter.
                </p>
              </div>
            </div>
          </section>

          <section className="panel hidden p-4 lg:block">
            <div className="flex items-center gap-3">
              <div className="grid size-8 place-items-center rounded-lg bg-sky-400/10 text-sky-300">
                <Check className="size-4" />
              </div>
              <div>
                <p className="text-xs font-medium">Private processing</p>
                <p className="mt-0.5 text-[10px] text-muted-foreground">Images are never stored by the app</p>
              </div>
            </div>
          </section>
        </aside>

        <section className="order-1 min-h-[630px] overflow-hidden rounded-xl border border-white/8 bg-[#0b0d0c] shadow-[0_28px_80px_rgb(0_0_0/28%)] lg:order-2">
          <div className="flex h-12 items-center justify-between border-b border-white/8 px-4">
            <div className="flex min-w-0 items-center gap-2">
              <span className="font-mono text-[10px] uppercase tracking-[0.16em] text-muted-foreground">Workspace</span>
              {image && (
                <span className="hidden rounded bg-white/5 px-2 py-1 font-mono text-[9px] text-muted-foreground sm:inline">
                  {image.width} × {image.height} → {image.width * scale} × {image.height * scale}
                </span>
              )}
            </div>
            {result && (
              <span className="flex items-center gap-1.5 font-mono text-[9px] uppercase tracking-wider text-accent">
                <CheckCircle2 className="size-3.5" /> Complete
              </span>
            )}
          </div>

          <div className="relative flex min-h-[518px] items-center justify-center overflow-hidden p-4 sm:p-7">
            <div className="stage-grid absolute inset-0 opacity-35" aria-hidden="true" />

            {!image ? (
              <button
                type="button"
                onClick={() => inputRef.current?.click()}
                onDragEnter={(event) => {
                  event.preventDefault();
                  setDragging(true);
                }}
                onDragOver={(event) => event.preventDefault()}
                onDragLeave={() => setDragging(false)}
                onDrop={(event) => {
                  event.preventDefault();
                  setDragging(false);
                  loadFile(event.dataTransfer.files[0]);
                }}
                className={`group relative z-10 flex min-h-[390px] w-full max-w-2xl flex-col items-center justify-center border border-dashed px-6 text-center transition duration-300 ${
                  dragging
                    ? 'border-accent bg-accent/[0.08] shadow-[inset_0_0_60px_rgb(184_255_61/7%)]'
                    : 'border-white/15 bg-black/20 hover:border-accent/55 hover:bg-white/[0.025]'
                }`}
              >
                <span className="relative mb-6 grid size-16 place-items-center rounded-xl border border-white/10 bg-white/[0.045] text-white transition group-hover:-translate-y-1 group-hover:border-accent/30 group-hover:text-accent">
                  <UploadCloud className="size-6" />
                  <span className="absolute -right-2 -top-2 grid size-6 place-items-center rounded-md bg-accent font-mono text-[9px] font-bold text-black">+</span>
                </span>
                <span className="text-xl font-semibold tracking-tight sm:text-2xl">Drop an image here</span>
                <span className="mt-2 max-w-sm text-sm leading-relaxed text-muted-foreground">or click to choose a file from your computer</span>
                <span className="mt-6 font-mono text-[9px] uppercase tracking-[0.16em] text-muted-foreground/60">JPG · PNG · WebP · max. 10 MB</span>
              </button>
            ) : isProcessing ? (
              <div className="relative z-10 w-full max-w-lg border border-white/10 bg-[#101311]/95 p-6 shadow-2xl sm:p-8">
                <div className="mb-8 flex items-center gap-4">
                  <div className="relative grid size-14 shrink-0 place-items-center rounded-xl border border-accent/20 bg-accent/10 text-accent">
                    <LoaderCircle className="size-6 animate-spin" />
                    <span className="absolute inset-0 animate-ping rounded-xl border border-accent/20" />
                  </div>
                  <div>
                    <p className="eyebrow">Pixelværk is processing</p>
                    <h2 className="mt-1 text-lg font-semibold">{stage}</h2>
                  </div>
                </div>
                <Progress value={progress} className="gap-2">
                  <ProgressLabel className="font-mono text-[9px] uppercase tracking-wider text-muted-foreground">Progress</ProgressLabel>
                  <output className="ml-auto font-mono text-[10px] tabular-nums text-accent">{progress}%</output>
                  <ProgressTrack className="col-span-2 h-1.5 bg-white/8">
                    <ProgressIndicator className="bg-accent shadow-[0_0_12px_rgb(184_255_61/60%)]" />
                  </ProgressTrack>
                </Progress>
                <p className="mt-5 text-[11px] leading-relaxed text-muted-foreground">
                  The first run downloads the model to your browser cache. The image is then processed locally in overlapping tiles to keep subjects and edges aligned.
                </p>
              </div>
            ) : result ? (
              <div className="relative z-10 flex h-full w-full flex-col items-center justify-center gap-4">
                <div
                  className="comparison relative max-h-[454px] max-w-full overflow-hidden border border-white/10 bg-black shadow-2xl"
                  style={{
                    aspectRatio: `${result.width} / ${result.height}`,
                    width: `min(100%, ${454 * (result.width / result.height)}px)`,
                  }}
                >
                  {/* Blob URLs are generated locally and must remain compatible with the static Vite build. */}
                  {/* oxlint-disable-next-line next/no-img-element */}
                  <img
                    src={result.url}
                    alt="Upscaled result"
                    className="absolute inset-0 size-full object-contain"
                  />
                  {/* oxlint-disable-next-line next/no-img-element */}
                  <img
                    src={image.url}
                    alt="Original"
                    className="absolute inset-0 size-full object-contain"
                    style={{ clipPath: `inset(0 ${100 - compare}% 0 0)` }}
                  />
                  <div className="pointer-events-none absolute inset-y-0 z-10 w-px bg-white shadow-[0_0_0_1px_rgb(0_0_0/30%),0_0_16px_rgb(255_255_255/25%)]" style={{ left: `${compare}%` }}>
                    <span className="absolute left-1/2 top-1/2 grid size-9 -translate-x-1/2 -translate-y-1/2 place-items-center rounded-full border border-white/20 bg-black/85 text-white shadow-lg">
                      <ArrowLeftRight className="size-4" />
                    </span>
                  </div>
                  <span className="pointer-events-none absolute left-3 top-3 rounded bg-black/75 px-2 py-1 font-mono text-[9px] uppercase tracking-wider text-white backdrop-blur">Original</span>
                  <span className="pointer-events-none absolute right-3 top-3 rounded bg-accent px-2 py-1 font-mono text-[9px] font-semibold uppercase tracking-wider text-black">{result.scale}× result</span>
                  <input
                    type="range"
                    min={0}
                    max={100}
                    value={compare}
                    onChange={(event) => setCompare(Number(event.target.value))}
                    aria-label="Compare original and result"
                    className="absolute inset-0 z-20 size-full cursor-ew-resize opacity-0"
                  />
                </div>
                <p className="flex items-center gap-2 font-mono text-[9px] uppercase tracking-[0.14em] text-muted-foreground">
                  <ArrowLeftRight className="size-3" /> Drag to compare
                </p>
              </div>
            ) : (
              <div className="relative z-10 flex h-full w-full items-center justify-center">
                <div className="relative max-h-[470px] max-w-full overflow-hidden border border-white/10 bg-black shadow-2xl">
                  {/* oxlint-disable-next-line next/no-img-element */}
                  <img
                    src={image.url}
                    alt="Selected original"
                    width={image.width}
                    height={image.height}
                    className="max-h-[470px] max-w-full object-contain"
                  />
                  <div className="absolute left-3 top-3 rounded bg-black/70 px-2 py-1 font-mono text-[9px] uppercase tracking-wider text-white backdrop-blur">Original</div>
                  <button
                    type="button"
                    aria-label="Remove image"
                    onClick={clearAll}
                    className="absolute right-3 top-3 grid size-8 place-items-center rounded-lg bg-black/70 text-white backdrop-blur transition hover:bg-white hover:text-black"
                  >
                    <X className="size-4" />
                  </button>
                </div>
              </div>
            )}

            <input
              ref={inputRef}
              type="file"
              accept="image/jpeg,image/png,image/webp"
              onChange={(event) => loadFile(event.target.files?.[0])}
              className="sr-only"
            />
          </div>

          <footer className="flex min-h-24 flex-col gap-3 border-t border-white/8 bg-white/[0.018] px-4 py-4 sm:flex-row sm:items-center sm:justify-between sm:px-5">
            <div className="min-w-0">
              {error ? (
                <p role="alert" className="max-w-xl text-xs leading-relaxed text-red-300">{error}</p>
              ) : result ? (
                <div className="flex min-w-0 items-center gap-3">
                  <div className="grid size-9 shrink-0 place-items-center rounded-lg bg-accent/10 text-accent"><WandSparkles className="size-4" /></div>
                  <div className="min-w-0">
                    <p className="truncate text-xs font-medium">{result.width} × {result.height} · PNG · {formatBytes(result.blob.size)}</p>
                    <p className="mt-0.5 font-mono text-[9px] uppercase tracking-wider text-muted-foreground">
                      {result.model} · {result.backend} · FP32 · {result.passes} AI {result.passes === 1 ? 'pass' : 'passes'} · {result.duration.toFixed(1)} sec.
                    </p>
                  </div>
                </div>
              ) : image ? (
                <div className="flex min-w-0 items-center gap-3">
                  <div className="grid size-9 shrink-0 place-items-center rounded-lg bg-white/5 text-muted-foreground"><ImageIcon className="size-4" /></div>
                  <div className="min-w-0">
                    <p className="truncate text-xs font-medium">{image.file.name}</p>
                    <p className="mt-0.5 font-mono text-[9px] uppercase tracking-wider text-muted-foreground">{formatBytes(image.file.size)} · {image.width} × {image.height}</p>
                  </div>
                </div>
              ) : (
                <div>
                  <p className="text-xs font-medium text-muted-foreground">Ready for an image</p>
                  <p className="mt-1 text-[10px] text-muted-foreground/55">The original is never overwritten</p>
                </div>
              )}
            </div>

            <div className="flex shrink-0 gap-2">
              {result && (
                <Button variant="outline" size="lg" onClick={clearAll} className="h-11 rounded-lg border-white/10 bg-transparent px-4 text-xs hover:bg-white/5">
                  <RotateCcw className="size-4" /> New image
                </Button>
              )}
              <Button
                size="lg"
                disabled={!image || isProcessing}
                onClick={result?.scale === scale ? downloadResult : processImage}
                className="h-11 min-w-[190px] rounded-lg bg-accent px-5 text-xs font-bold text-black shadow-[0_0_28px_rgb(184_255_61/14%)] hover:bg-[#c8ff6a]"
              >
                {result?.scale === scale ? (
                  <><ArrowDownToLine className="size-4" /> Download PNG</>
                ) : image ? (
                  <><Zap className="size-4 fill-current" /> Upscale to {scale}×</>
                ) : (
                  <><ArrowDownToLine className="size-4" /> Choose an image first</>
                )}
              </Button>
            </div>
          </footer>
        </section>
      </div>

      {showInfo && (
        <div className="fixed inset-0 z-50 grid place-items-center bg-black/75 p-4 backdrop-blur-sm">
          <button
            type="button"
            aria-label="Close technical information"
            onClick={() => setShowInfo(false)}
            className="absolute inset-0 cursor-default"
          />
          <dialog
            open
            aria-modal="true"
            aria-labelledby="technique-title"
            className="relative z-10 m-0 w-full max-w-lg rounded-xl border border-white/10 bg-[#151815] p-6 text-foreground shadow-2xl sm:p-7"
          >
            <div className="flex items-start justify-between gap-4">
              <div>
                <p className="eyebrow">How Pixelværk works</p>
                <h2 id="technique-title" className="mt-2 text-xl font-semibold">Super-resolution without image generation</h2>
              </div>
              <button type="button" aria-label="Close" onClick={() => setShowInfo(false)} className="grid size-8 place-items-center rounded-lg text-muted-foreground hover:bg-white/5 hover:text-white"><X className="size-4" /></button>
            </div>
            <div className="mt-6 grid gap-3">
              <div className="rounded-lg border border-white/8 bg-white/[0.025] p-4">
                <div className="flex items-center gap-2 text-sm font-semibold"><Sparkles className="size-4 text-accent" /> Swin2SR real-world</div>
                <p className="mt-2 text-xs leading-relaxed text-muted-foreground">A dedicated image super-resolution model analyzes colors, edges, and local structures directly from the original pixels. The PSNR variant prioritizes source fidelity over creative details.</p>
              </div>
              <div className="rounded-lg border border-white/8 bg-white/[0.025] p-4">
                <div className="flex items-center gap-2 text-sm font-semibold"><CheckCircle2 className="size-4 text-sky-300" /> Precision pipeline</div>
                <p className="mt-2 text-xs leading-relaxed text-muted-foreground">The model processes overlapping tiles in full FP32 precision. Outputs at 16× and 32× receive a second reconstruction pass, while the original alpha channel is preserved.</p>
              </div>
            </div>
            <p className="mt-5 text-[11px] leading-relaxed text-muted-foreground/75">No prompt is sent, and the app does not create a new composition. A single AI pass powers 2×–8×. At 16× and 32×, the reconstructed 4× result receives a second tiled Swin2SR pass for a true 16× detail stage; 32× then uses a final deterministic 2× enlargement. The first run downloads the model, while later runs normally use the browser cache.</p>
          </dialog>
        </div>
      )}

      {scaleNotice && (
        <Dialog open onOpenChange={(open) => !open && setScaleNotice(null)}>
          <DialogContent className="max-w-xl gap-0 overflow-hidden border border-amber-200/15 bg-[#111411] p-0 text-foreground shadow-[0_32px_100px_rgb(0_0_0/65%)] ring-0">
            <div className="border-b border-white/8 bg-[linear-gradient(120deg,rgb(251_191_36/0.12),transparent_58%)] px-5 py-5 sm:px-6">
              <div className="mb-4 flex items-center gap-2 font-mono text-[9px] uppercase tracking-[0.2em] text-amber-200/80">
                <TriangleAlert className="size-3.5" /> Output envelope
              </div>
              <DialogHeader className="gap-2 pr-8">
                <DialogTitle className="text-xl font-semibold leading-tight sm:text-2xl">
                  {scaleNotice.requestedScale}× needs a smaller original
                </DialogTitle>
                <DialogDescription className="max-w-lg text-xs leading-relaxed text-muted-foreground sm:text-sm">
                  This is a browser memory limit, not a problem with your image. The requested output would be too large to process reliably on this device.
                </DialogDescription>
              </DialogHeader>
            </div>

            <div className="grid gap-4 px-5 py-5 sm:px-6">
              <div className="grid grid-cols-2 gap-px overflow-hidden rounded-lg border border-white/8 bg-white/8 sm:grid-cols-3">
                <div className="bg-[#151815] p-3.5">
                  <p className="font-mono text-[8px] uppercase tracking-[0.16em] text-muted-foreground">Original</p>
                  <p className="mt-1.5 text-sm font-semibold">{scaleNotice.imageWidth} × {scaleNotice.imageHeight}</p>
                </div>
                <div className="bg-[#151815] p-3.5">
                  <p className="font-mono text-[8px] uppercase tracking-[0.16em] text-muted-foreground">Requested</p>
                  <p className="mt-1.5 text-sm font-semibold text-amber-100">
                    {scaleNotice.imageWidth * scaleNotice.requestedScale} × {scaleNotice.imageHeight * scaleNotice.requestedScale}
                  </p>
                </div>
                <div className="col-span-2 bg-[#151815] p-3.5 sm:col-span-1">
                  <p className="font-mono text-[8px] uppercase tracking-[0.16em] text-muted-foreground">Output load</p>
                  <p className="mt-1.5 text-sm font-semibold">
                    {formatMegapixels(
                      scaleNotice.imageWidth * scaleNotice.requestedScale,
                      scaleNotice.imageHeight * scaleNotice.requestedScale,
                    )}
                  </p>
                </div>
              </div>

              {scaleNotice.requestedScale >= 16 && (
                <div className="rounded-lg border border-accent/15 bg-accent/[0.045] p-4">
                  <div className="flex items-center gap-2 text-xs font-semibold text-white">
                    <ScanLine className="size-4 text-accent" /> What {scaleNotice.requestedScale}× means
                  </div>
                  <p className="mt-2 text-[11px] leading-relaxed text-muted-foreground sm:text-xs">
                    Swin2SR runs twice for large outputs, creating a true 16× detail stage from the original. A 16× export uses that reconstruction directly; 32× adds a final deterministic 2× enlargement. For a square image, {scaleNotice.requestedScale}× works up to roughly {getApproximateSquareSourceLimit(scaleNotice.requestedScale)} × {getApproximateSquareSourceLimit(scaleNotice.requestedScale)} px.
                  </p>
                </div>
              )}

              <p className="text-[10px] leading-relaxed text-muted-foreground/70">
                Pixelværk limits exports to 8192 px per side and 64 megapixels to avoid crashes, blank files, and failed downloads.
              </p>
            </div>

            <DialogFooter className="m-0 flex-col-reverse rounded-none border-white/8 bg-white/[0.025] px-5 py-4 sm:flex-row sm:px-6">
              <DialogClose render={<Button variant="outline" className="border-white/10 bg-transparent" />}>
                Close
              </DialogClose>
              {scaleNotice.safeScale ? (
                <Button onClick={() => selectScale(scaleNotice.safeScale!)} className="bg-accent font-semibold text-black hover:bg-[#c8ff6a]">
                  Use {scaleNotice.safeScale}× instead
                </Button>
              ) : (
                <Button
                  onClick={() => {
                    setScaleNotice(null);
                    inputRef.current?.click();
                  }}
                  className="bg-accent font-semibold text-black hover:bg-[#c8ff6a]"
                >
                  Choose a smaller image
                </Button>
              )}
            </DialogFooter>
          </DialogContent>
        </Dialog>
      )}
    </main>
  );
}
