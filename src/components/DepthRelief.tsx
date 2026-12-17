import { useEffect, useRef, useState } from 'react';
import { mountDepthMesh, type DepthMeshHandle, type DepthMeshSource } from '../3d';

interface DepthReliefProps {
  source: DepthMeshSource;
  depthScale: number;
  smoothing: number;
  edgeThreshold: number;
  showEdges: boolean;
  paused?: boolean;
}

/**
 * React wrapper around the Three.js bas-relief (src/3d/objects/DepthMesh.ts).
 * Errors from mounting (e.g. no WebGL) propagate to the nearest ErrorBoundary.
 */
export function DepthRelief({
  source,
  depthScale,
  smoothing,
  edgeThreshold,
  showEdges,
  paused = false,
}: DepthReliefProps) {
  const hostRef = useRef<HTMLDivElement | null>(null);
  const handleRef = useRef<DepthMeshHandle | null>(null);
  const latestProps = useRef({ source, depthScale, smoothing, edgeThreshold, showEdges, paused });
  const mountedSourceRef = useRef<DepthMeshSource | null>(null);
  const [layersPending, setLayersPending] = useState(false);
  const [contextLost, setContextLost] = useState(false);

  useEffect(() => {
    latestProps.current = { source, depthScale, smoothing, edgeThreshold, showEdges, paused };
  });

  useEffect(() => {
    const host = hostRef.current;
    if (!host) return;
    const init = latestProps.current;
    mountedSourceRef.current = init.source;
    const handle = mountDepthMesh(host, init.source, {
      depthScale: init.depthScale,
      smoothing: init.smoothing,
      edgeThreshold: init.edgeThreshold,
      showEdges: init.showEdges,
      paused: init.paused,
      onLayersPending: setLayersPending,
      onContextChange: (ok) => setContextLost(!ok),
    });
    handleRef.current = handle;
    return () => {
      handle.dispose();
      handleRef.current = null;
      mountedSourceRef.current = null;
    };
  }, []);

  useEffect(() => {
    if (!handleRef.current || mountedSourceRef.current === source) return;
    mountedSourceRef.current = source;
    handleRef.current.setSource(source);
  }, [source]);

  useEffect(() => {
    handleRef.current?.setDepthScale(depthScale);
  }, [depthScale]);

  useEffect(() => {
    handleRef.current?.setSmoothing(smoothing);
  }, [smoothing]);

  useEffect(() => {
    handleRef.current?.setEdgeThreshold(edgeThreshold);
  }, [edgeThreshold]);

  useEffect(() => {
    handleRef.current?.setShowEdges(showEdges);
  }, [showEdges]);

  useEffect(() => {
    handleRef.current?.setPaused(paused);
  }, [paused]);

  return (
    <div
      className="relative w-full overflow-hidden rounded-lg border border-border bg-bg-deep"
      style={{
        aspectRatio: String(source.aspect ?? source.width / source.height),
        maxHeight: '70vh',
      }}
    >
      <div ref={hostRef} className="h-full w-full cursor-move touch-none" />
      {layersPending && (
        <span
          role="status"
          className="pixel-note pointer-events-none absolute top-3 right-3 flex items-center gap-2 rounded-full bg-bg-deep/80 px-3 py-1 text-[0.68rem] text-text-soft backdrop-blur"
        >
          <span className="h-2 w-2 animate-pulse rounded-full bg-accent" />
          Przeliczam siatkę 3D…
        </span>
      )}
      {contextLost && (
        <div
          role="alert"
          className="pixel-note absolute inset-0 flex items-center justify-center bg-bg-deep/85 px-6 text-center text-[0.75rem] text-text-soft"
        >
          Karta graficzna zresetowała kontekst WebGL – czekam na przywrócenie podglądu 3D…
        </div>
      )}
    </div>
  );
}
