'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import NextImage from 'next/image';
import {
  ArrowDownToLine,
  ArrowLeftRight,
  Check,
  CheckCircle2,
  ImageIcon,
  Info,
  Layers3,
  LoaderCircle,
  RotateCcw,
  ScanLine,
  Sparkles,
  UploadCloud,
  WandSparkles,
  X,
  Zap,
} from 'lucide-react';

import { Button } from '@/components/ui/button';
import {
  Progress,
  ProgressIndicator,
  ProgressLabel,
  ProgressTrack,
} from '@/components/ui/progress';
import { Slider } from '@/components/ui/slider';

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
  method: 'ai' | 'precision';
  model?: string;
  cost?: number;
  duration: number;
  note?: string;
};

type ApiStatus = {
  configured: boolean;
  model: string;
};

type UpscaleScale = 2 | 4 | 8 | 16 | 32;

const MAX_FILE_SIZE = 10 * 1024 * 1024;
const MAX_OUTPUT_PIXELS = 64_000_000;
const MAX_OUTPUT_DIMENSION = 8192;
const MAX_SHARPEN_PIXELS = 16_000_000;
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

function formatBytes(bytes: number) {
  if (bytes < 1024 * 1024) return `${Math.round(bytes / 1024)} KB`;
  return `${(bytes / 1024 / 1024).toFixed(1)} MB`;
}

function dataUrlToBlob(dataUrl: string) {
  const [header, content] = dataUrl.split(',', 2);
  const mime = header.match(/data:([^;]+)/)?.[1] || 'image/png';
  const bytes = atob(content);
  const output = new Uint8Array(bytes.length);
  for (let index = 0; index < bytes.length; index += 1) {
    output[index] = bytes.charCodeAt(index);
  }
  return new Blob([output], { type: mime });
}

function canvasToBlob(canvas: HTMLCanvasElement) {
  return new Promise<Blob>((resolve, reject) => {
    canvas.toBlob((blob) => {
      if (blob) resolve(blob);
      else reject(new Error('Billedet kunne ikke eksporteres.'));
    }, 'image/png');
  });
}

async function renderExactSize(
  source: Blob,
  width: number,
  height: number,
  strength: number,
  onProgress?: (value: number) => void,
) {
  const bitmap = await createImageBitmap(source);
  const sourceCanvas = document.createElement('canvas');
  sourceCanvas.width = bitmap.width;
  sourceCanvas.height = bitmap.height;
  const sourceContext = sourceCanvas.getContext('2d', { alpha: true, willReadFrequently: true });
  if (!sourceContext) throw new Error('Browserens billedmotor kunne ikke startes.');
  sourceContext.drawImage(bitmap, 0, 0);
  bitmap.close();
  onProgress?.(55);

  const sourcePixels = sourceCanvas.width * sourceCanvas.height;
  if (sourcePixels <= MAX_SHARPEN_PIXELS && sourceCanvas.width > 2 && sourceCanvas.height > 2) {
    const imageData = sourceContext.getImageData(0, 0, sourceCanvas.width, sourceCanvas.height);
    const original = new Uint8ClampedArray(imageData.data);
    const output = imageData.data;
    const rowStride = sourceCanvas.width * 4;
    const amount = 0.08 + (Math.min(100, Math.max(0, strength)) / 100) * 0.28;

    for (let y = 1; y < sourceCanvas.height - 1; y += 1) {
      for (let x = 1; x < sourceCanvas.width - 1; x += 1) {
        const index = y * rowStride + x * 4;
        for (let channel = 0; channel < 3; channel += 1) {
          const center = original[index + channel];
          const edge =
            center * 4 -
            original[index - 4 + channel] -
            original[index + 4 + channel] -
            original[index - rowStride + channel] -
            original[index + rowStride + channel];
          output[index + channel] = center + edge * amount;
        }
      }
      if (y % 240 === 0) {
        onProgress?.(55 + Math.round((y / sourceCanvas.height) * 18));
        await new Promise((resolve) => requestAnimationFrame(resolve));
      }
    }
    sourceContext.putImageData(imageData, 0, 0);
  }

  onProgress?.(76);
  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  const context = canvas.getContext('2d', { alpha: true });
  if (!context) throw new Error('Browserens billedmotor kunne ikke startes.');
  context.imageSmoothingEnabled = true;
  context.imageSmoothingQuality = 'high';
  context.drawImage(sourceCanvas, 0, 0, width, height);
  onProgress?.(96);
  return canvasToBlob(canvas);
}

function loadDimensions(url: string) {
  return new Promise<{ width: number; height: number }>((resolve, reject) => {
    const preview = new Image();
    preview.onload = () => resolve({ width: preview.naturalWidth, height: preview.naturalHeight });
    preview.onerror = () => reject(new Error('Billedet kunne ikke læses.'));
    preview.src = url;
  });
}

export default function Home() {
  const inputRef = useRef<HTMLInputElement>(null);
  const [image, setImage] = useState<ImageInfo | null>(null);
  const [result, setResult] = useState<ResultInfo | null>(null);
  const [scale, setScale] = useState<UpscaleScale>(4);
  const [mode, setMode] = useState<'precision' | 'ai'>('ai');
  const [strength, setStrength] = useState(62);
  const [compare, setCompare] = useState(50);
  const [dragging, setDragging] = useState(false);
  const [error, setError] = useState('');
  const [progress, setProgress] = useState(0);
  const [stage, setStage] = useState('');
  const [isProcessing, setIsProcessing] = useState(false);
  const [showInfo, setShowInfo] = useState(false);
  const [apiStatus, setApiStatus] = useState<ApiStatus | null>(null);

  useEffect(() => {
    fetch('/api/status')
      .then((response) => response.json() as Promise<ApiStatus>)
      .then(setApiStatus)
      .catch(() => setApiStatus({ configured: false, model: 'Ikke tilgængelig' }));
  }, []);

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
      setError('Vælg et JPG-, PNG- eller WebP-billede.');
      return;
    }
    if (file.size > MAX_FILE_SIZE) {
      setError('Billedet må højst fylde 10 MB.');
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
      setScale((current) =>
        isScaleSupported(nextImage, current)
          ? current
          : getLargestSupportedScale(nextImage) || 2,
      );
      setResult((previous) => {
        if (previous) URL.revokeObjectURL(previous.url);
        return null;
      });
    };
    preview.onerror = () => {
      URL.revokeObjectURL(url);
      setError('Billedet kunne ikke læses. Prøv en anden fil.');
    };
    preview.src = url;
  }, []);

  const clearAll = () => {
    setImage(null);
    setResult(null);
    setError('');
    setProgress(0);
    setCompare(50);
    if (inputRef.current) inputRef.current.value = '';
  };

  const processImage = async () => {
    if (!image || isProcessing) return;
    const targetWidth = image.width * scale;
    const targetHeight = image.height * scale;
    if (!isScaleSupported(image, scale)) {
      const largestScale = getLargestSupportedScale(image);
      setError(
        largestScale
          ? `${scale}× ville overstige browserens sikre grænse på ${MAX_OUTPUT_DIMENSION}px eller 64 megapixels. Højeste sikre valg til dette billede er ${largestScale}×.`
          : 'Originalen er for stor til sikker browserbehandling. Brug et mindre kildebillede.',
      );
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
    setStage('Læser originalens struktur');

    let simulatedProgress: ReturnType<typeof setInterval> | undefined;
    try {
      let outputBlob: Blob;
      let outputMethod: 'ai' | 'precision' = mode;
      let model: string | undefined;
      let cost: number | undefined;
      let note: string | undefined;

      if (mode === 'ai' && apiStatus?.configured) {
        setProgress(24);
        setStage('AI rekonstruerer fine detaljer');
        simulatedProgress = setInterval(() => {
          setProgress((current) => Math.min(86, current + Math.max(1, Math.round((88 - current) / 12))));
        }, 550);

        try {
          const body = new FormData();
          body.append('image', image.file);
          body.append('scale', String(scale));
          body.append('strength', String(strength));
          const response = await fetch('/api/upscale', { method: 'POST', body });
          const payload = (await response.json()) as {
            image?: string;
            model?: string;
            cost?: number;
            error?: string;
          };
          if (!response.ok || !payload.image) {
            throw new Error(payload.error || 'AI-behandlingen mislykkedes.');
          }
          if (simulatedProgress) clearInterval(simulatedProgress);
          setProgress(90);
          setStage('Låser den præcise outputstørrelse');
          const generatedBlob = dataUrlToBlob(payload.image);
          outputBlob = await renderExactSize(
            generatedBlob,
            targetWidth,
            targetHeight,
            strength,
            setProgress,
          );
          model = payload.model;
          cost = payload.cost;
        } catch (aiError) {
          if (simulatedProgress) clearInterval(simulatedProgress);
          outputMethod = 'precision';
          note = `${aiError instanceof Error ? aiError.message : 'AI-tjenesten svarede ikke.'} Den lokale skarphedsmotor færdiggjorde billedet i stedet.`;
          setProgress(48);
          setStage('Skifter sikkert til lokal skarphed');
          outputBlob = await renderExactSize(
            image.file,
            targetWidth,
            targetHeight,
            strength,
            setProgress,
          );
        }
      } else {
        if (mode === 'ai') {
          outputMethod = 'precision';
          note = 'OpenRouter-nøglen er ikke sat endnu, så den lokale skarphedsmotor blev brugt.';
        }
        setProgress(42);
        setStage('Forstærker kanter og skalerer præcist');
        outputBlob = await renderExactSize(image.file, targetWidth, targetHeight, strength, setProgress);
      }

      const url = URL.createObjectURL(outputBlob);
      const dimensions = await loadDimensions(url);
      setProgress(100);
      setStage('Færdig');
      setResult({
        blob: outputBlob,
        url,
        width: dimensions.width,
        height: dimensions.height,
        method: outputMethod,
        model,
        cost,
        duration: (performance.now() - startedAt) / 1000,
        note,
      });
    } catch (processingError) {
      setProgress(0);
      setStage('');
      setError(
        processingError instanceof Error
          ? processingError.message
          : 'Der opstod en fejl under billedbehandlingen.',
      );
    } finally {
      if (simulatedProgress) clearInterval(simulatedProgress);
      setIsProcessing(false);
    }
  };

  const downloadResult = () => {
    if (!result || !image) return;
    const cleanName = image.file.name.replace(/\.[^.]+$/, '');
    const link = document.createElement('a');
    link.href = result.url;
    link.download = `${cleanName}-pixelvaerk-${scale}x.png`;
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
              <span
                className={`size-1.5 rounded-full ${
                  apiStatus?.configured
                    ? 'bg-accent shadow-[0_0_9px_rgb(184_255_61/70%)]'
                    : 'bg-amber-400 shadow-[0_0_9px_rgb(251_191_36/70%)]'
                }`}
              />
              {apiStatus === null
                ? 'Kontrollerer AI'
                : apiStatus.configured
                  ? 'OpenRouter klar'
                  : 'Lokal skarphed klar'}
            </span>
            <Button
              variant="ghost"
              size="sm"
              onClick={() => setShowInfo(true)}
              className="h-9 rounded-lg px-3 text-xs text-muted-foreground hover:bg-white/5 hover:text-white"
            >
              <Info className="size-3.5" />
              Om teknikken
            </Button>
          </div>
        </div>
      </header>

      <div className="mx-auto grid max-w-[1480px] grid-cols-1 gap-5 px-4 py-5 sm:px-7 lg:grid-cols-[310px_minmax(0,1fr)] lg:py-7">
        <aside className="order-2 flex flex-col gap-4 lg:order-1">
          <section className="panel p-4">
            <div className="mb-4 flex items-start justify-between gap-4">
              <div>
                <p className="eyebrow">01 / Metode</p>
                <h2 className="mt-1 text-sm font-semibold">Vælg behandling</h2>
              </div>
              <Sparkles className="mt-0.5 size-4 text-accent" />
            </div>

            <fieldset className="grid grid-cols-2 gap-2">
              <legend className="sr-only">Upscale-metode</legend>
              <button
                type="button"
                aria-pressed={mode === 'ai'}
                disabled={isProcessing}
                onClick={() => setMode('ai')}
                className={`method-card ${mode === 'ai' ? 'method-card-active' : ''}`}
              >
                <Sparkles className="size-4" />
                <span>AI-detalje</span>
                <small>Genskaber fine detaljer</small>
              </button>
              <button
                type="button"
                aria-pressed={mode === 'precision'}
                disabled={isProcessing}
                onClick={() => setMode('precision')}
                className={`method-card ${mode === 'precision' ? 'method-card-active' : ''}`}
              >
                <Layers3 className="size-4" />
                <span>Skarp lokal</span>
                <small>Kantskarp uden AI-ændringer</small>
              </button>
            </fieldset>
          </section>

          <section className="panel p-4">
            <div className="mb-4">
              <p className="eyebrow">02 / Output</p>
              <h2 className="mt-1 text-sm font-semibold">Opløsning</h2>
            </div>

            <div className="grid grid-cols-3 gap-2">
              {SCALE_OPTIONS.map((value) => {
                const supported = !image || isScaleSupported(image, value);
                return (
                  <button
                    key={value}
                    type="button"
                    disabled={isProcessing || !supported}
                    title={
                      supported
                        ? `${value}× på hver led`
                        : `For stort til dette billede (maks. ${MAX_OUTPUT_DIMENSION}px / 64 MP)`
                    }
                    onClick={() => setScale(value)}
                    className={`rounded-lg border px-3 py-3 text-left transition disabled:cursor-not-allowed disabled:opacity-30 ${
                      scale === value
                        ? 'border-accent/60 bg-accent/10 text-white'
                        : 'border-white/8 bg-black/10 text-muted-foreground hover:border-white/15'
                    }`}
                  >
                    <span className="block text-lg font-semibold">{value}×</span>
                    <span className="font-mono text-[8px] uppercase tracking-wider">{value * value}× pixels</span>
                  </button>
                );
              })}
            </div>

            <p className="mt-3 text-[10px] leading-relaxed text-muted-foreground/65">
              16× og 32× er til små originaler. Valg deaktiveres automatisk, hvis output ville overstige 8192 px eller 64 MP.
            </p>

            <div className="mt-5 border-t border-white/8 pt-4">
              <div className="mb-3 flex items-center justify-between">
                <label htmlFor="strength" className="text-xs font-medium text-muted-foreground">Detaljestyrke</label>
                <span className="font-mono text-xs text-accent">{strength}%</span>
              </div>
              <Slider
                id="strength"
                min={20}
                max={100}
                step={1}
                value={[strength]}
                disabled={isProcessing}
                onValueChange={(value) => setStrength(Number(value))}
                className="[&_[data-slot=slider-range]]:bg-accent [&_[data-slot=slider-thumb]]:border-accent [&_[data-slot=slider-thumb]]:bg-accent"
              />
              <p className="mt-3 text-[11px] leading-relaxed text-muted-foreground/70">
                {mode === 'ai'
                  ? 'Lavere styrke prioriterer originalen. Højere styrke beder AI om mere rekonstruktion.'
                  : 'Styrer den lokale kantforstærkning før opskalering. Højere er skarpere, men kan fremhæve støj.'}
              </p>
            </div>
          </section>

          <section className="panel hidden p-4 lg:block">
            <div className="flex items-center gap-3">
              <div className="grid size-8 place-items-center rounded-lg bg-sky-400/10 text-sky-300">
                <Check className="size-4" />
              </div>
              <div>
                <p className="text-xs font-medium">Privat behandling</p>
                <p className="mt-0.5 text-[10px] text-muted-foreground">Ingen billeder gemmes i appen</p>
              </div>
            </div>
          </section>
        </aside>

        <section className="order-1 min-h-[630px] overflow-hidden rounded-xl border border-white/8 bg-[#0b0d0c] shadow-[0_28px_80px_rgb(0_0_0/28%)] lg:order-2">
          <div className="flex h-12 items-center justify-between border-b border-white/8 px-4">
            <div className="flex min-w-0 items-center gap-2">
              <span className="font-mono text-[10px] uppercase tracking-[0.16em] text-muted-foreground">Arbejdsflade</span>
              {image && (
                <span className="hidden rounded bg-white/5 px-2 py-1 font-mono text-[9px] text-muted-foreground sm:inline">
                  {image.width} × {image.height} → {image.width * scale} × {image.height * scale}
                </span>
              )}
            </div>
            {result && (
              <span className="flex items-center gap-1.5 font-mono text-[9px] uppercase tracking-wider text-accent">
                <CheckCircle2 className="size-3.5" /> Færdig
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
                <span className="text-xl font-semibold tracking-tight sm:text-2xl">Slip et billede her</span>
                <span className="mt-2 max-w-sm text-sm leading-relaxed text-muted-foreground">eller klik for at vælge en fil fra din computer</span>
                <span className="mt-6 font-mono text-[9px] uppercase tracking-[0.16em] text-muted-foreground/60">JPG · PNG · WebP · maks. 10 MB</span>
              </button>
            ) : isProcessing ? (
              <div className="relative z-10 w-full max-w-lg border border-white/10 bg-[#101311]/95 p-6 shadow-2xl sm:p-8">
                <div className="mb-8 flex items-center gap-4">
                  <div className="relative grid size-14 shrink-0 place-items-center rounded-xl border border-accent/20 bg-accent/10 text-accent">
                    <LoaderCircle className="size-6 animate-spin" />
                    <span className="absolute inset-0 animate-ping rounded-xl border border-accent/20" />
                  </div>
                  <div>
                    <p className="eyebrow">Pixelværk behandler</p>
                    <h2 className="mt-1 text-lg font-semibold">{stage}</h2>
                  </div>
                </div>
                <Progress value={progress} className="gap-2">
                  <ProgressLabel className="font-mono text-[9px] uppercase tracking-wider text-muted-foreground">Fremskridt</ProgressLabel>
                  <output className="ml-auto font-mono text-[10px] tabular-nums text-accent">{progress}%</output>
                  <ProgressTrack className="col-span-2 h-1.5 bg-white/8">
                    <ProgressIndicator className="bg-accent shadow-[0_0_12px_rgb(184_255_61/60%)]" />
                  </ProgressTrack>
                </Progress>
                <p className="mt-5 text-[11px] leading-relaxed text-muted-foreground">
                  {mode === 'ai' && apiStatus?.configured
                    ? 'AI-modellen bevarer motiv, ansigter, tekst og komposition, mens manglende detaljer rekonstrueres.'
                    : 'Billedet skaleres i flere præcise trin for at minimere sløring og bevare kompositionen.'}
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
                  <NextImage
                    src={result.url}
                    alt="Opskaleret resultat"
                    fill
                    unoptimized
                    sizes="(min-width: 1024px) 70vw, 100vw"
                    className="object-contain"
                  />
                  <NextImage
                    src={image.url}
                    alt="Originalbillede"
                    fill
                    unoptimized
                    sizes="(min-width: 1024px) 70vw, 100vw"
                    className="object-contain"
                    style={{ clipPath: `inset(0 ${100 - compare}% 0 0)` }}
                  />
                  <div className="pointer-events-none absolute inset-y-0 z-10 w-px bg-white shadow-[0_0_0_1px_rgb(0_0_0/30%),0_0_16px_rgb(255_255_255/25%)]" style={{ left: `${compare}%` }}>
                    <span className="absolute left-1/2 top-1/2 grid size-9 -translate-x-1/2 -translate-y-1/2 place-items-center rounded-full border border-white/20 bg-black/85 text-white shadow-lg">
                      <ArrowLeftRight className="size-4" />
                    </span>
                  </div>
                  <span className="pointer-events-none absolute left-3 top-3 rounded bg-black/75 px-2 py-1 font-mono text-[9px] uppercase tracking-wider text-white backdrop-blur">Original</span>
                  <span className="pointer-events-none absolute right-3 top-3 rounded bg-accent px-2 py-1 font-mono text-[9px] font-semibold uppercase tracking-wider text-black">{scale}× resultat</span>
                  <input
                    type="range"
                    min={0}
                    max={100}
                    value={compare}
                    onChange={(event) => setCompare(Number(event.target.value))}
                    aria-label="Sammenlign original og resultat"
                    className="absolute inset-0 z-20 size-full cursor-ew-resize opacity-0"
                  />
                </div>
                <p className="flex items-center gap-2 font-mono text-[9px] uppercase tracking-[0.14em] text-muted-foreground">
                  <ArrowLeftRight className="size-3" /> Træk for at sammenligne
                </p>
              </div>
            ) : (
              <div className="relative z-10 flex h-full w-full items-center justify-center">
                <div className="relative max-h-[470px] max-w-full overflow-hidden border border-white/10 bg-black shadow-2xl">
                  <NextImage
                    src={image.url}
                    alt="Valgt originalbillede"
                    width={image.width}
                    height={image.height}
                    unoptimized
                    className="max-h-[470px] max-w-full object-contain"
                  />
                  <div className="absolute left-3 top-3 rounded bg-black/70 px-2 py-1 font-mono text-[9px] uppercase tracking-wider text-white backdrop-blur">Original</div>
                  <button
                    type="button"
                    aria-label="Fjern billede"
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
                      {result.method === 'ai' ? result.model || 'AI-detail' : 'Skarp lokal motor'} · {result.duration.toFixed(1)} sek.
                      {typeof result.cost === 'number' ? ` · $${result.cost.toFixed(4)}` : ''}
                    </p>
                    {result.note && <p className="mt-1 text-[10px] text-amber-300/80">{result.note}</p>}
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
                  <p className="text-xs font-medium text-muted-foreground">Klar til et billede</p>
                  <p className="mt-1 text-[10px] text-muted-foreground/55">Originalen overskrives aldrig</p>
                </div>
              )}
            </div>

            <div className="flex shrink-0 gap-2">
              {result && (
                <Button variant="outline" size="lg" onClick={clearAll} className="h-11 rounded-lg border-white/10 bg-transparent px-4 text-xs hover:bg-white/5">
                  <RotateCcw className="size-4" /> Nyt billede
                </Button>
              )}
              <Button
                size="lg"
                disabled={!image || isProcessing}
                onClick={result ? downloadResult : processImage}
                className="h-11 min-w-[190px] rounded-lg bg-accent px-5 text-xs font-bold text-black shadow-[0_0_28px_rgb(184_255_61/14%)] hover:bg-[#c8ff6a]"
              >
                {result ? (
                  <><ArrowDownToLine className="size-4" /> Download PNG</>
                ) : image ? (
                  <><Zap className="size-4 fill-current" /> Opskalér til {scale}×</>
                ) : (
                  <><ArrowDownToLine className="size-4" /> Vælg billede først</>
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
            aria-label="Luk information om teknikken"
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
                <p className="eyebrow">Sådan virker Pixelværk</p>
                <h2 id="technique-title" className="mt-2 text-xl font-semibold">To motorer, ét præcist output</h2>
              </div>
              <button type="button" aria-label="Luk" onClick={() => setShowInfo(false)} className="grid size-8 place-items-center rounded-lg text-muted-foreground hover:bg-white/5 hover:text-white"><X className="size-4" /></button>
            </div>
            <div className="mt-6 grid gap-3">
              <div className="rounded-lg border border-white/8 bg-white/[0.025] p-4">
                <div className="flex items-center gap-2 text-sm font-semibold"><Sparkles className="size-4 text-accent" /> AI-detalje</div>
                <p className="mt-2 text-xs leading-relaxed text-muted-foreground">OpenRouter sender billedet til en image-editing-model med en streng bevaringsinstruks. Resultatet låses derefter til den valgte størrelse fra 2× til 32×.</p>
              </div>
              <div className="rounded-lg border border-white/8 bg-white/[0.025] p-4">
                <div className="flex items-center gap-2 text-sm font-semibold"><Layers3 className="size-4 text-sky-300" /> Skarp lokal</div>
                <p className="mt-2 text-xs leading-relaxed text-muted-foreground">Kanter forstærkes på originalen før én højkvalitets-opskalering. Det undgår den gentagne udglatning, der gjorde den tidligere version blød, og ændrer ikke motivet.</p>
              </div>
            </div>
            <p className="mt-5 text-[11px] leading-relaxed text-muted-foreground/75">AI kan rekonstruere troværdige detaljer, men kan ikke kende information, der aldrig fandtes i originalen. Brug lokal tilstand til dokumenter, logoer og motiver, der ikke må ændres. 16× og 32× er kun mulige for små originaler på grund af browserens hukommelsesgrænser.</p>
          </dialog>
        </div>
      )}
    </main>
  );
}
