import { useCallback, useEffect, useRef, useState } from 'react';
import {
  type ProviderId,
  PROVIDERS,
  loadSelectedProvider,
  saveSelectedProvider,
  loadApiKey,
  saveApiKey,
  DepthAbortedError,
  getDepthEstimator,
  modelInputSize,
  type DepthBackend,
  type DepthBackendPreference,
  type DepthProgress,
  describeImage,
  type SceneDescription,
} from '../ai';
import type { DepthMeshSource } from '../3d';
import { DepthRelief } from './DepthRelief';
import { WindowView3D } from './WindowView3D';
import { ErrorBoundary, ErrorCard } from './ErrorBoundary';

type PreviewMode = '2d' | '3d';

interface DepthRunInfo {
  backend: DepthBackend;
  fallbackReason?: string;
  inferenceMs: number;
}

const BACKEND_LABEL: Record<DepthBackend, string> = {
  webgpu: 'WebGPU (karta graficzna)',
  wasm: 'WASM (procesor)',
};

/** One-line description of what the worker is doing right now. */
function depthStatusText(p: DepthProgress): string {
  const on = p.backend ? ` – ${BACKEND_LABEL[p.backend]}` : '';
  switch (p.stage) {
    case 'download': {
      if (!p.totalBytes) return 'Pobieram model…';
      const mb = (b: number) => (b / 1024 / 1024).toFixed(0);
      return `Pobieram model… ${mb(p.loadedBytes ?? 0)} / ${mb(p.totalBytes)} MB`;
    }
    case 'init':
      return `Uruchamiam model${on}…`;
    case 'inference':
      return `Liczę głębię${on}…`;
    case 'postprocess':
      return 'Przygotowuję mapę głębi…';
  }
}

/** Edge threshold slider value that means "keep every triangle". */
const EDGE_OFF = 12;

/** Cap 3D colour textures at 2K so 12–48 MP camera photos upload without stalling WebGL. */
const MAX_3D_TEXTURE_SIDE = 2048;

interface DecodedPhoto {
  image: ImageBitmap;
  naturalWidth: number;
  naturalHeight: number;
  aspect: number;
  dispose(): void;
}

async function resizeBitmap(
  src: ImageBitmapSource,
  width: number,
  height: number,
  quality: ResizeQuality = 'high',
): Promise<ImageBitmap> {
  try {
    return await createImageBitmap(src, {
      resizeWidth: width,
      resizeHeight: height,
      resizeQuality: quality,
    });
  } catch {
    const bmp = src instanceof ImageBitmap ? src : await createImageBitmap(src);
    const canvas = document.createElement('canvas');
    canvas.width = width;
    canvas.height = height;
    canvas.getContext('2d')?.drawImage(bmp, 0, 0, width, height);
    if (!(src instanceof ImageBitmap)) bmp.close();
    return createImageBitmap(canvas);
  }
}

async function decodePhotoFor3D(blob: Blob): Promise<DecodedPhoto> {
  const full = await createImageBitmap(blob).catch(() => {
    throw new Error('Nie udało się wczytać zdjęcia (uszkodzony lub nieobsługiwany plik)');
  });
  const naturalWidth = full.width;
  const naturalHeight = full.height;
  const aspect = naturalWidth / Math.max(1, naturalHeight);
  const maxSide = Math.max(naturalWidth, naturalHeight);
  if (maxSide <= MAX_3D_TEXTURE_SIDE) {
    return {
      image: full,
      naturalWidth,
      naturalHeight,
      aspect,
      dispose: () => full.close(),
    };
  }
  const scale = MAX_3D_TEXTURE_SIDE / maxSide;
  const tw = Math.max(1, Math.round(naturalWidth * scale));
  const th = Math.max(1, Math.round(naturalHeight * scale));
  try {
    const scaled = await resizeBitmap(full, tw, th, 'high');
    full.close();
    return {
      image: scaled,
      naturalWidth,
      naturalHeight,
      aspect,
      dispose: () => scaled.close(),
    };
  } catch {
    return {
      image: full,
      naturalWidth,
      naturalHeight,
      aspect,
      dispose: () => full.close(),
    };
  }
}

function blobToDataUrl(blob: Blob): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result));
    reader.onerror = () => reject(new Error('Nie udało się odczytać pliku zdjęcia'));
    reader.readAsDataURL(blob);
  });
}

export function AiSection() {
  const [provider, setProvider] = useState<ProviderId>(loadSelectedProvider);
  const [apiKey, setApiKey] = useState(() => loadApiKey(loadSelectedProvider()));
  const [showKey, setShowKey] = useState(false);
  const [keySaved, setKeySaved] = useState(false);

  const [file, setFile] = useState<File | null>(null);
  const [preview, setPreview] = useState<string | null>(null);
  const [photoAspect, setPhotoAspect] = useState<number | null>(null);
  const [depthUrl, setDepthUrl] = useState<string | null>(null);
  const [depthStatus, setDepthStatus] = useState<DepthProgress | null>(null);
  const [depthError, setDepthError] = useState<string | null>(null);
  const [depthRun, setDepthRun] = useState<DepthRunInfo | null>(null);
  const [backendPref, setBackendPref] = useState<DepthBackendPreference>('auto');
  const [description, setDescription] = useState<SceneDescription | null>(null);
  const [descLoading, setDescLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const [depthSource, setDepthSource] = useState<DepthMeshSource | null>(null);
  const [previewMode, setPreviewMode] = useState<PreviewMode>('3d');
  const [depthScale, setDepthScale] = useState(0.35);
  const [smoothing, setSmoothing] = useState(2);
  const [edgeThreshold, setEdgeThreshold] = useState(3);
  const [showEdges, setShowEdges] = useState(false);

  // Until depth is estimated the window shows the photo flat (constant depth).
  const [flatSource, setFlatSource] = useState<DepthMeshSource | null>(null);
  const photoPromiseRef = useRef<Promise<DecodedPhoto> | null>(null);
  const windowSource = depthSource ?? flatSource;

  useEffect(() => {
    if (!file) {
      photoPromiseRef.current = null;
      return;
    }
    let cancelled = false;
    let resolved: DecodedPhoto | null = null;
    const promise = decodePhotoFor3D(file);
    photoPromiseRef.current = promise;
    promise
      .then((decoded) => {
        if (cancelled) {
          decoded.dispose();
          return;
        }
        resolved = decoded;
        setPhotoAspect(decoded.aspect);
        const w = 64;
        const h = Math.max(1, Math.round(w / decoded.aspect));
        setFlatSource({
          image: decoded.image,
          depth: new Float32Array(w * h),
          width: w,
          height: h,
          aspect: decoded.aspect,
        });
      })
      .catch(() => {
        if (!cancelled) setFlatSource(null);
      });
    return () => {
      cancelled = true;
      if (photoPromiseRef.current === promise) photoPromiseRef.current = null;
      if (resolved) {
        const toDispose = resolved;
        // Defer bitmap close by one tick so unmounting WebGL views finish first.
        setTimeout(() => toDispose.dispose(), 0);
      }
    };
  }, [file]);

  /** Increments on every run / new photo, so late results of an old run are ignored. */
  const depthRunId = useRef(0);
  const depthRunning = depthStatus !== null;

  // Release object URLs for both the photo preview and the depth PNG to avoid leaking blobs.
  useEffect(() => {
    if (!preview) return;
    return () => URL.revokeObjectURL(preview);
  }, [preview]);

  useEffect(() => {
    if (!depthUrl) return;
    return () => URL.revokeObjectURL(depthUrl);
  }, [depthUrl]);

  // Unmounting mid-run stops the worker (the model stays cached on disk).
  useEffect(() => {
    return () => {
      const estimator = getDepthEstimator();
      if (estimator.busy) estimator.abort();
    };
  }, []);

  const handleProviderChange = useCallback((id: ProviderId) => {
    setProvider(id);
    saveSelectedProvider(id);
    setApiKey(loadApiKey(id));
    setKeySaved(false);
  }, []);

  const handleSaveKey = useCallback(() => {
    saveApiKey(provider, apiKey);
    setKeySaved(true);
    setTimeout(() => setKeySaved(false), 2000);
  }, [provider, apiKey]);

  const handleFile = useCallback((e: React.ChangeEvent<HTMLInputElement>) => {
    const f = e.target.files?.[0];
    if (!f) return;
    const estimator = getDepthEstimator();
    if (estimator.busy) estimator.abort();
    depthRunId.current++;
    setDepthStatus(null);
    setDepthError(null);
    setDepthRun(null);
    setDepthUrl(null);
    setDepthSource(null);
    setFlatSource(null);
    setPhotoAspect(null);
    setDescription(null);
    setError(null);
    setFile(f);
    setPreview(URL.createObjectURL(f));
  }, []);

  const handleDepth = useCallback(async () => {
    if (!file) return;
    const runId = ++depthRunId.current;
    const isCurrent = () => runId === depthRunId.current;
    setDepthError(null);
    setDepthStatus({ overall: 0, stage: 'download' });
    try {
      const decoded = await (photoPromiseRef.current ?? decodePhotoFor3D(file));
      if (!isCurrent()) return;

      // Pre-scale the worker input bitmap to the model's patch size (~504 px long side) so we
      // transfer <1 MB instead of a 12–48 MP uncompressed bitmap.
      const inputDims = modelInputSize(decoded.naturalWidth, decoded.naturalHeight);
      const bitmap = await resizeBitmap(decoded.image, inputDims.width, inputDims.height, 'medium');

      // Model download, inference and PNG encoding all run in a Web Worker – the page and
      // the 3D view stay responsive the whole time.
      const result = await getDepthEstimator().estimate(bitmap, {
        backend: backendPref,
        onProgress: (p) => {
          if (isCurrent()) setDepthStatus(p);
        },
      });
      if (!isCurrent()) return;

      setDepthUrl(URL.createObjectURL(result.png));
      setDepthRun({
        backend: result.backend,
        fallbackReason: result.fallbackReason,
        inferenceMs: result.inferenceMs,
      });
      // The same already-decoded GPU bitmap and native-size depth map feed all previews.
      setDepthSource({
        image: decoded.image,
        depth: result.depth,
        width: result.width,
        height: result.height,
        aspect: decoded.aspect,
      });
    } catch (err) {
      if (!isCurrent() || err instanceof DepthAbortedError) return;
      setDepthError(err instanceof Error ? err.message : 'Błąd estymacji głębi');
    } finally {
      if (isCurrent()) setDepthStatus(null);
    }
  }, [file, backendPref]);

  const handleCancelDepth = useCallback(() => {
    depthRunId.current++;
    getDepthEstimator().abort();
    setDepthStatus(null);
  }, []);

  const handleDescribe = useCallback(async () => {
    if (!file) return;
    setError(null);
    setDescLoading(true);
    try {
      const dataUrl = await blobToDataUrl(file);
      const result = await describeImage(dataUrl, provider);
      setDescription(result);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Błąd opisu sceny');
    } finally {
      setDescLoading(false);
    }
  }, [file, provider]);

  const currentProvider = PROVIDERS.find((p) => p.id === provider)!;

  return (
    <section id="ai" className="w-full px-(--page-gutter) py-16">
      <p className="pixel-note mb-2.5 text-[0.75rem] font-bold tracking-[0.2em] text-accent uppercase">
        Sztuczna Inteligencja
      </p>
      <h2 className="mb-10 font-serif text-[length:clamp(2rem,4.5vw,3.25rem)] leading-[1.1] font-medium text-text">
        Zrób okno z własnego zdjęcia
      </h2>

      {/* Image upload (shared by all AI tools) */}
      <div className="mb-10">
        <h3 className="mb-4 text-[1rem] font-semibold text-text">Wrzuć zdjęcie</h3>
        <label className="group flex cursor-pointer flex-col items-center gap-3 rounded-xl border-2 border-dashed border-border px-6 py-10 transition-colors hover:border-accent/50 hover:bg-accent/4">
          <UploadIcon />
          <span className="pixel-note text-[0.8rem] text-text-soft group-hover:text-accent">
            {file ? file.name : 'Kliknij lub przeciągnij zdjęcie (JPG / PNG)'}
          </span>
          <input
            type="file"
            accept="image/jpeg,image/png,image/webp"
            onChange={handleFile}
            className="sr-only"
          />
        </label>
      </div>

      {/* 3D window: every uploaded photo becomes the view outside */}
      {windowSource && (
        <article className="mb-10 rounded-2xl border border-border bg-surface/60 px-6 py-7 mobile:px-4">
          <p className="mb-1 text-[0.8rem] font-bold tracking-[0.18em] text-accent uppercase">3D</p>
          <h3 className="mb-2 font-serif text-[1.6rem] leading-tight font-medium text-text">
            Widok z apartamentu
          </h3>
          <p className="mb-6 text-[0.95rem] leading-[1.6] text-text-soft">
            Zdjęcie jest widokiem za przeszkloną ścianą apartamentu – od podłogi do sufitu, od
            ściany do ściany. Rusz myszką, żeby przejść się przed szybą: szprosy i firanki
            przesuwają się na tle widoku, słońce rysuje ich cienie na podłodze, nocą zapalają się
            światła w suficie, a szyba mocniej odbija pokój. Krople deszczu załamują obraz, a
            firanki to symulacja tkaniny poruszana wiatrem. Kliknij „Pełny ekran”, żeby cały ekran
            stał się oknem.
            {!depthSource && ' Bez mapy głębi widok jest płaski – policz głębię w „AI nr 1”.'}
          </p>
          <ErrorBoundary
            resetKey={preview}
            fallback={(err, reset) => (
              <ErrorCard title="Widok 3D niedostępny" message={err.message} onRetry={reset} />
            )}
          >
            <WindowView3D
              source={windowSource}
              depthScale={depthScale}
              smoothing={smoothing}
              paused={depthRunning}
            />
          </ErrorBoundary>
        </article>
      )}

      {/* AI #1 – depth estimation */}
      <article className="mb-10 rounded-2xl border border-border bg-surface/60 px-6 py-7 mobile:px-4">
        {preview ? (
          <>
            <div className="grid grid-cols-2 gap-6 mobile:grid-cols-1">
              <figure>
                <figcaption className="pixel-note mb-2 text-[0.75rem] font-semibold text-text-soft">
                  Oryginał
                </figcaption>
                <img
                  src={preview}
                  alt="Załadowane zdjęcie"
                  className="w-full rounded-lg border border-border"
                />
              </figure>
              <figure>
                <figcaption className="pixel-note mb-2 text-[0.75rem] font-semibold text-text-soft">
                  Mapa głębi
                </figcaption>
                {depthUrl ? (
                  <img
                    src={depthUrl}
                    alt="Mapa głębi"
                    style={photoAspect ? { aspectRatio: String(photoAspect) } : undefined}
                    className="w-full rounded-lg border border-border object-fill"
                  />
                ) : (
                  <div className="flex aspect-video items-center justify-center rounded-lg border border-border bg-bg-deep">
                    <span className="pixel-note text-[0.75rem] text-text-muted">
                      Kliknij &quot;Estymuj głębię&quot; poniżej
                    </span>
                  </div>
                )}
              </figure>
            </div>

            <div className="mt-6 flex flex-wrap items-center gap-3">
              <span className="pixel-note text-[0.75rem] font-semibold text-text">
                Akcelerator:
              </span>
              <div
                role="radiogroup"
                aria-label="Akcelerator modelu"
                className="inline-flex rounded-lg border border-border bg-bg-deep p-1"
              >
                {(
                  [
                    ['auto', 'Auto (WebGPU → WASM)'],
                    ['wasm', 'Tylko WASM (CPU)'],
                  ] as const
                ).map(([value, label]) => (
                  <button
                    key={value}
                    type="button"
                    role="radio"
                    aria-checked={backendPref === value}
                    disabled={depthRunning}
                    onClick={() => setBackendPref(value)}
                    className={`cursor-pointer rounded-md px-3 py-1.5 text-[0.8rem] font-semibold transition-colors disabled:cursor-not-allowed ${
                      backendPref === value
                        ? 'bg-accent text-accent-ink'
                        : 'text-text-soft hover:text-accent'
                    }`}
                  >
                    {label}
                  </button>
                ))}
              </div>
            </div>

            <div className="mt-4 flex flex-wrap items-center gap-4">
              <button
                type="button"
                onClick={handleDepth}
                disabled={depthRunning}
                className="cursor-pointer rounded-lg bg-accent px-6 py-3 text-[0.9rem] font-semibold text-accent-ink transition-colors hover:bg-accent-hover disabled:cursor-wait disabled:opacity-60"
              >
                {depthRunning
                  ? `Analizuję… ${Math.round(depthStatus.overall * 100)}%`
                  : depthUrl
                    ? 'Policz głębię ponownie'
                    : 'Estymuj głębię'}
              </button>
              {depthRunning && (
                <button
                  type="button"
                  onClick={handleCancelDepth}
                  className="cursor-pointer rounded-lg border border-border px-5 py-3 text-[0.9rem] font-semibold text-text-soft transition-colors hover:border-accent hover:text-accent"
                >
                  Anuluj
                </button>
              )}
              {depthUrl && !depthRunning && (
                <span className="pixel-note flex items-center gap-2 text-[0.72rem] text-text-muted">
                  daleko
                  <span className="h-2.5 w-28 rounded-full bg-linear-to-r from-black to-white" />
                  blisko
                </span>
              )}
            </div>

            {depthRunning && (
              <div className="mt-4 max-w-md" aria-live="polite">
                <div
                  role="progressbar"
                  aria-label="Postęp estymacji głębi"
                  aria-valuemin={0}
                  aria-valuemax={100}
                  aria-valuenow={Math.round(depthStatus.overall * 100)}
                  className="h-2 overflow-hidden rounded-full bg-bg-deep"
                >
                  <div
                    className="h-full rounded-full bg-accent transition-all duration-300"
                    style={{ width: `${Math.round(depthStatus.overall * 100)}%` }}
                  />
                </div>
                <p className="pixel-note mt-2 text-[0.72rem] text-text-muted">
                  {depthStatusText(depthStatus)}
                </p>
              </div>
            )}

            {depthRun && !depthRunning && (
              <p className="pixel-note mt-3 text-[0.72rem] text-text-muted">
                Policzone w Web Workerze na: <strong>{BACKEND_LABEL[depthRun.backend]}</strong>,
                inferencja {Math.round(depthRun.inferenceMs)} ms.
                {depthRun.fallbackReason && (
                  <span className="block text-amber-300/80">
                    Użyto zapasowego WASM – {depthRun.fallbackReason}
                  </span>
                )}
              </p>
            )}

            {depthError && (
              <div className="mt-4 max-w-2xl">
                <ErrorCard
                  title="Nie udało się policzyć głębi"
                  message={depthError}
                  onRetry={handleDepth}
                />
                {backendPref === 'auto' && (
                  <button
                    type="button"
                    onClick={() => setBackendPref('wasm')}
                    className="mt-2 cursor-pointer text-[0.8rem] text-text-muted underline hover:text-accent"
                  >
                    Przełącz na „Tylko WASM (CPU)” i spróbuj jeszcze raz
                  </button>
                )}
              </div>
            )}

            {depthSource && (
              <div className="mt-8">
                <div className="mb-4 flex flex-wrap items-center gap-3">
                  <span className="text-[0.9rem] font-semibold text-text">Podgląd:</span>
                  <div
                    role="radiogroup"
                    aria-label="Rodzaj podglądu"
                    className="inline-flex rounded-lg border border-border bg-bg-deep p-1"
                  >
                    {(
                      [
                        ['2d', '2D (warstwy)'],
                        ['3d', '3D (płaskorzeźba)'],
                      ] as const
                    ).map(([mode, label]) => (
                      <button
                        key={mode}
                        type="button"
                        role="radio"
                        aria-checked={previewMode === mode}
                        onClick={() => setPreviewMode(mode)}
                        className={`cursor-pointer rounded-md px-4 py-2 text-[0.85rem] font-semibold transition-colors ${
                          previewMode === mode
                            ? 'bg-accent text-accent-ink'
                            : 'text-text-soft hover:text-accent'
                        }`}
                      >
                        {label}
                      </button>
                    ))}
                  </div>
                </div>

                {previewMode === '3d' ? (
                  <>
                    <ErrorBoundary
                      resetKey={depthSource}
                      fallback={(err, reset) => (
                        <ErrorCard
                          title="Podgląd 3D niedostępny"
                          message={err.message}
                          onRetry={reset}
                        />
                      )}
                    >
                      <DepthRelief
                        source={depthSource}
                        depthScale={depthScale}
                        smoothing={smoothing}
                        edgeThreshold={edgeThreshold >= EDGE_OFF ? 1e9 : edgeThreshold}
                        showEdges={showEdges}
                        paused={depthRunning}
                      />
                    </ErrorBoundary>
                    <div className="mt-4 grid max-w-2xl grid-cols-2 gap-6 mobile:grid-cols-1">
                      <label className="pixel-note text-[0.75rem] text-text-soft">
                        Siła głębi: {depthScale.toFixed(2)}
                        <input
                          type="range"
                          min={0}
                          max={1}
                          step={0.01}
                          value={depthScale}
                          onChange={(e) => setDepthScale(Number(e.target.value))}
                          className="mt-2 block w-full accent-accent"
                        />
                      </label>
                      <label className="pixel-note text-[0.75rem] text-text-soft">
                        Wygładzenie: {smoothing}
                        <input
                          type="range"
                          min={0}
                          max={8}
                          step={1}
                          value={smoothing}
                          onChange={(e) => setSmoothing(Number(e.target.value))}
                          className="mt-2 block w-full accent-accent"
                        />
                      </label>
                      <label className="pixel-note text-[0.75rem] text-text-soft">
                        Próg krawędzi:{' '}
                        {edgeThreshold >= EDGE_OFF ? 'wyłączony' : edgeThreshold.toFixed(1)}
                        <input
                          type="range"
                          min={0.5}
                          max={EDGE_OFF}
                          step={0.5}
                          value={edgeThreshold}
                          onChange={(e) => setEdgeThreshold(Number(e.target.value))}
                          className="mt-2 block w-full accent-accent"
                        />
                      </label>
                      <label className="flex items-center gap-2 self-end pixel-note text-[0.75rem] text-text-soft">
                        <input
                          type="checkbox"
                          checked={showEdges}
                          onChange={(e) => setShowEdges(e.target.checked)}
                          className="accent-accent"
                        />
                        Pokaż odrzucane krawędzie (debug)
                      </label>
                    </div>
                    <p className="pixel-note mt-2 text-[0.72rem] text-text-muted">
                      Rusz myszką nad obrazem – kamera Three.js obraca się wokół płaskorzeźby.
                      Trójkąty rozciągnięte na skoku głębi są odrzucane, a dziury zasłania rozmyta
                      warstwa tła.
                    </p>
                  </>
                ) : (
                  <div className="flex aspect-video max-h-[70vh] w-full items-center justify-center rounded-lg border border-border bg-bg-deep px-6 text-center">
                    <span className="pixel-note text-[0.75rem] text-text-muted">
                      Podgląd 2D – cięcie zdjęcia na warstwy paralaksy (PixiJS) jest w
                      przygotowaniu.
                    </span>
                  </div>
                )}
              </div>
            )}
          </>
        ) : null}
      </article>

      {/* Scene description via an LLM provider */}
      <article className="mb-10 rounded-2xl border border-border bg-surface/60 px-6 py-7 mobile:px-4">
        <h3 className="mb-4 font-serif text-[1.6rem] leading-tight font-medium text-text">
          Opis sceny
        </h3>

        <div className="grid grid-cols-2 gap-8 mobile:grid-cols-1">
          <div>
            <h4 className="mb-3 text-[0.95rem] font-semibold text-text">Provider API</h4>
            <div className="grid grid-cols-3 gap-3 mobile:grid-cols-1">
              {PROVIDERS.map((p) => (
                <button
                  key={p.id}
                  type="button"
                  onClick={() => handleProviderChange(p.id)}
                  className={`cursor-pointer rounded-xl border px-5 py-4 text-left transition-all duration-200 ${
                    provider === p.id
                      ? 'border-accent bg-accent/10 text-text shadow-[0_0_16px_rgb(242_181_68/0.12)]'
                      : 'border-border bg-surface text-text-soft hover:border-border-strong'
                  }`}
                >
                  <span className="block text-[1rem] font-semibold">{p.label}</span>
                </button>
              ))}
            </div>
          </div>

          <div>
            <label className="mb-3 block text-[0.95rem] font-semibold text-text">
              Klucz API — {currentProvider.label}
            </label>
            <div className="flex gap-3">
              <div className="relative flex-1">
                <input
                  type={showKey ? 'text' : 'password'}
                  value={apiKey}
                  onChange={(e) => {
                    setApiKey(e.target.value);
                    setKeySaved(false);
                  }}
                  placeholder={currentProvider.apiKeyPlaceholder}
                  className="w-full rounded-lg border border-border bg-bg-deep px-4 py-3 pr-12 text-[0.9rem] text-text placeholder:text-text-muted focus:border-accent focus:outline-none"
                />
                <button
                  type="button"
                  onClick={() => setShowKey((s) => !s)}
                  className="absolute top-1/2 right-3 -translate-y-1/2 cursor-pointer text-text-muted transition-colors hover:text-accent"
                  aria-label={showKey ? 'Ukryj klucz' : 'Pokaż klucz'}
                >
                  {showKey ? <EyeOffIcon /> : <EyeIcon />}
                </button>
              </div>
              <button
                type="button"
                onClick={handleSaveKey}
                className="shrink-0 cursor-pointer rounded-lg bg-accent px-5 py-3 text-[0.9rem] font-semibold text-accent-ink transition-colors hover:bg-accent-hover"
              >
                {keySaved ? 'Zapisano!' : 'Zapisz'}
              </button>
            </div>
            <p className="pixel-note mt-2 text-[0.72rem] text-text-muted">
              Klucz zapisywany jest lokalnie w przeglądarce (localStorage). Potrzebny tylko do opisu
              sceny.
            </p>
          </div>
        </div>

        <button
          type="button"
          onClick={handleDescribe}
          disabled={!preview || descLoading || !apiKey}
          className="mt-6 cursor-pointer rounded-lg border border-border bg-surface px-6 py-3 text-[0.9rem] font-semibold text-text transition-colors hover:border-accent hover:text-accent disabled:cursor-not-allowed disabled:opacity-40"
        >
          {descLoading ? 'Opisuję scenę…' : `Opisz scenę (${currentProvider.label})`}
        </button>

        {description && (
          <div className="mt-6 rounded-xl border border-border bg-bg-deep px-6 py-5">
            <p className="pixel-note mb-3 text-[0.85rem] leading-[1.6] text-text">
              {description.description}
            </p>
            <p className="mb-2 pixel-note text-[0.75rem] text-text-soft">
              <strong>Nastrój:</strong> {description.mood}
            </p>
            {description.suggestedSounds.length > 0 && (
              <div className="flex flex-wrap gap-2">
                <span className="pixel-note text-[0.75rem] text-text-soft">Dźwięki:</span>
                {description.suggestedSounds.map((s) => (
                  <span
                    key={s}
                    className="pixel-note rounded-full bg-accent/12 px-3 py-0.5 text-[0.72rem] text-accent"
                  >
                    {s}
                  </span>
                ))}
              </div>
            )}
          </div>
        )}
      </article>

      {error && (
        <div className="rounded-lg border border-red-500/30 bg-red-500/8 px-5 py-3 text-[0.9rem] text-red-300">
          {error}
        </div>
      )}
    </section>
  );
}

function EyeIcon() {
  return (
    <svg
      width="18"
      height="18"
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="2"
    >
      <path d="M1 12s4-8 11-8 11 8 11 8-4 8-11 8-11-8-11-8z" />
      <circle cx="12" cy="12" r="3" />
    </svg>
  );
}

function EyeOffIcon() {
  return (
    <svg
      width="18"
      height="18"
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="2"
    >
      <path d="M17.94 17.94A10.07 10.07 0 0112 20c-7 0-11-8-11-8a18.45 18.45 0 015.06-5.94M9.9 4.24A9.12 9.12 0 0112 4c7 0 11 8 11 8a18.5 18.5 0 01-2.16 3.19m-6.72-1.07a3 3 0 11-4.24-4.24" />
      <line x1="1" y1="1" x2="23" y2="23" />
    </svg>
  );
}

function UploadIcon() {
  return (
    <svg
      width="32"
      height="32"
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.5"
      className="text-text-muted group-hover:text-accent"
    >
      <path d="M21 15v4a2 2 0 01-2 2H5a2 2 0 01-2-2v-4M17 8l-5-5-5 5M12 3v12" />
    </svg>
  );
}
