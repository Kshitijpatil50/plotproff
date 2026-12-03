import React, { useEffect, useRef, useState } from 'react';
import L from 'leaflet';
import { Layers, Crosshair, Plus, Minus } from 'lucide-react';
import { MAP_CENTER, MAP_DEFAULT_ZOOM } from '../config';
import type { PlotDoc, PlotStatus } from '../types';

interface LeafletMapProps {
  plots?: PlotDoc[];
  plotStatuses?: Record<number, PlotStatus>;
  selectedPlotId?: number;
  highlightPolygon?: [number, number][];
  isDrawing?: boolean;
  onPolygonDrawn?: (points: [number, number][]) => void;
  onDrawingReset?: () => void;
  onPlotClick?: (plotId: number) => void;
  heightClass?: string;
  interactive?: boolean;
  pulsePlotId?: number | null;
}

function escapeHtml(str: string): string {
  return str.replace(/[&<>"']/g, (c) => {
    switch (c) {
      case '&': return '&amp;';
      case '<': return '&lt;';
      case '>': return '&gt;';
      case '"': return '&quot;';
      case "'": return '&#39;';
      default: return c;
    }
  });
}

export const LeafletMap: React.FC<LeafletMapProps> = ({
  plots = [],
  plotStatuses = {},
  selectedPlotId,
  highlightPolygon,
  isDrawing = false,
  onPolygonDrawn,
  onDrawingReset,
  onPlotClick,
  heightClass = 'h-96',
  interactive = true,
  pulsePlotId = null,
}) => {
  const containerRef = useRef<HTMLDivElement>(null);
  const mapRef = useRef<L.Map | null>(null);
  const layersRef = useRef<{
    tileLayer: L.TileLayer | null;
    polygonsGroup: L.FeatureGroup | null;
    drawGroup: L.FeatureGroup | null;
  }>({
    tileLayer: null,
    polygonsGroup: null,
    drawGroup: null,
  });

  const onPolygonDrawnRef = useRef(onPolygonDrawn);
  const onPlotClickRef = useRef(onPlotClick);
  onPolygonDrawnRef.current = onPolygonDrawn;
  onPlotClickRef.current = onPlotClick;

  const [tileMode, setTileMode] = useState<'satellite' | 'street'>('satellite');
  const drawnPointsRef = useRef<[number, number][]>([]);
  const [drawnCount, setDrawnCount] = useState(0);
  const lastFitKeyRef = useRef<string>('');

  useEffect(() => {
    if (!containerRef.current || mapRef.current) return;

    const map = L.map(containerRef.current, {
      center: MAP_CENTER,
      zoom: MAP_DEFAULT_ZOOM,
      zoomControl: false,
      attributionControl: false,
    });
    mapRef.current = map;

    const satTile = L.tileLayer(
      'https://mt1.google.com/vt/lyrs=y&x={x}&y={y}&z={z}',
      { maxZoom: 21, maxNativeZoom: 19 }
    );
    satTile.addTo(map);
    layersRef.current.tileLayer = satTile;

    const polyGroup = L.featureGroup().addTo(map);
    layersRef.current.polygonsGroup = polyGroup;

    const drawGroup = L.featureGroup().addTo(map);
    layersRef.current.drawGroup = drawGroup;

    const timer1 = setTimeout(() => map.invalidateSize({ pan: false }), 200);
    const timer2 = setTimeout(() => map.invalidateSize({ pan: false }), 600);

    const observer = new ResizeObserver(() => {
      map.invalidateSize({ pan: false });
    });
    observer.observe(containerRef.current);

    return () => {
      clearTimeout(timer1);
      clearTimeout(timer2);
      observer.disconnect();
      map.remove();
      mapRef.current = null;
    };
  }, []);

  const toggleTileMode = () => {
    const map = mapRef.current;
    if (!map) return;

    if (layersRef.current.tileLayer) {
      map.removeLayer(layersRef.current.tileLayer);
    }

    if (tileMode === 'satellite') {
      const street = L.tileLayer('https://tile.openstreetmap.org/{z}/{x}/{y}.png', {
        maxZoom: 19,
      }).addTo(map);
      layersRef.current.tileLayer = street;
      setTileMode('street');
    } else {
      const sat = L.tileLayer('https://mt1.google.com/vt/lyrs=y&x={x}&y={y}&z={z}', {
        maxZoom: 21,
        maxNativeZoom: 19,
      }).addTo(map);
      layersRef.current.tileLayer = sat;
      setTileMode('satellite');
    }
  };

  useEffect(() => {
    const map = mapRef.current;
    if (!map) return;

    const container = map.getContainer();
    container.style.cursor = isDrawing ? 'crosshair' : '';

    const handleClick = (e: L.LeafletMouseEvent) => {
      if (!isDrawing) return;
      if (drawnPointsRef.current.length >= 4) return;

      const pt: [number, number] = [e.latlng.lat, e.latlng.lng];
      const next = [...drawnPointsRef.current, pt];
      drawnPointsRef.current = next;
      setDrawnCount(next.length);

      const drawGroup = layersRef.current.drawGroup;
      if (drawGroup) {
        drawGroup.clearLayers();
        next.forEach(([lat, lng]) => {
          const marker = L.circleMarker([lat, lng], {
            radius: 6,
            fillColor: '#facc15',
            color: '#1e3a8a',
            weight: 2,
            fillOpacity: 0.95,
          });
          drawGroup.addLayer(marker);
        });

        if (next.length >= 3) {
          const poly = L.polygon(next, {
            color: '#2563eb',
            fillColor: '#3b82f6',
            fillOpacity: 0.25,
            weight: 2.5,
            dashArray: next.length === 4 ? undefined : '4,4',
          });
          drawGroup.addLayer(poly);
        }
      }

      if (next.length === 4 && onPolygonDrawnRef.current) {
        onPolygonDrawnRef.current(next);
      }
    };

    if (isDrawing) {
      map.on('click', handleClick);
    }

    return () => {
      container.style.cursor = '';
      map.off('click', handleClick);
    };
  }, [isDrawing]);

  useEffect(() => {
    if (!isDrawing) {
      drawnPointsRef.current = [];
      setDrawnCount(0);
      layersRef.current.drawGroup?.clearLayers();
      return;
    }

    if (highlightPolygon && highlightPolygon.length === 4) {
      drawnPointsRef.current = highlightPolygon;
      setDrawnCount(4);
      layersRef.current.drawGroup?.clearLayers();
    } else if (!highlightPolygon && drawnPointsRef.current.length === 4) {
      drawnPointsRef.current = [];
      setDrawnCount(0);
      layersRef.current.drawGroup?.clearLayers();
    }
  }, [isDrawing, highlightPolygon]);

  useEffect(() => {
    const map = mapRef.current;
    const group = layersRef.current.polygonsGroup;
    if (!map || !group) return;

    group.clearLayers();

    if (highlightPolygon && highlightPolygon.length >= 3) {
      const status = selectedPlotId ? plotStatuses[selectedPlotId] || 'clear' : 'clear';
      const color =
        status === 'disputed_frozen' ? '#ef4444' : status === 'sale_pending' ? '#eab308' : '#2563eb';

      const poly = L.polygon(highlightPolygon, {
        color,
        weight: 3.5,
        fillColor: color,
        fillOpacity: 0.35,
      });

      highlightPolygon.forEach(([lat, lng], i) => {
        const dot = L.circleMarker([lat, lng], {
          radius: 5,
          color: '#ffffff',
          weight: 1.5,
          fillColor: color,
          fillOpacity: 1,
        });
        dot.bindTooltip(`Vertex #${i + 1}<br/>${lat.toFixed(6)}, ${lng.toFixed(6)}`, {
          direction: 'top',
        });
        group.addLayer(dot);
      });

      group.addLayer(poly);

      const fitKey = `single:${selectedPlotId || ''}:${JSON.stringify(highlightPolygon)}`;
      if (lastFitKeyRef.current !== fitKey) {
        lastFitKeyRef.current = fitKey;
        try {
          const bounds = poly.getBounds();
          if (bounds.isValid()) {
            map.fitBounds(bounds, { padding: [40, 40], maxZoom: 18 });
          }
        } catch {}
      }
      return;
    }

    if (plots.length > 0) {
      plots.forEach((p) => {
        if (!p.polygon || p.polygon.length < 3) return;

        const status = plotStatuses[p.id] || 'clear';
        const isSelected = selectedPlotId === p.id;
        const isPulsing = pulsePlotId === p.id;

        const color =
          status === 'disputed_frozen' ? '#ef4444' : status === 'sale_pending' ? '#eab308' : '#3b82f6';

        const poly = L.polygon(p.polygon, {
          color: isSelected || isPulsing ? '#ffffff' : color,
          weight: isSelected || isPulsing ? 3.5 : 2,
          fillColor: color,
          fillOpacity: isSelected ? 0.55 : isPulsing ? 0.45 : 0.28,
        });

        const statusLabel =
          status === 'disputed_frozen'
            ? 'Disputed · Frozen'
            : status === 'sale_pending'
            ? 'Sale Pending Escrow'
            : 'Clear Title';

        poly.bindTooltip(
          `<div class="p-1 text-xs">
            <strong class="text-sm font-bold block">Plot #${p.id} (Survey ${escapeHtml(p.surveyNo)})</strong>
            <span class="text-slate-500">${escapeHtml(p.village)} · ${p.areaSqm} m²</span>
            <div class="mt-1 font-semibold" style="color: ${color}">${statusLabel}</div>
          </div>`,
          { direction: 'top', sticky: true }
        );

        if (interactive) {
          poly.on('click', () => {
            onPlotClickRef.current?.(p.id);
          });
        }

        group.addLayer(poly);
        if (isPulsing) {
          poly.bringToFront();
        }
      });

      const fitKey = `multi:${plots.map((p) => p.id).join(',')}`;
      if (lastFitKeyRef.current !== fitKey) {
        lastFitKeyRef.current = fitKey;
        try {
          const bounds = group.getBounds();
          if (bounds.isValid() && (!selectedPlotId || !highlightPolygon)) {
            map.fitBounds(bounds, { padding: [30, 30] });
          }
        } catch {}
      }
    }
  }, [plots, plotStatuses, selectedPlotId, highlightPolygon, pulsePlotId, interactive]);

  const recenter = () => {
    const map = mapRef.current;
    if (!map) return;
    const group = layersRef.current.polygonsGroup;
    if (group) {
      try {
        const bounds = group.getBounds();
        if (bounds.isValid()) {
          map.fitBounds(bounds, { padding: [36, 36], maxZoom: 18 });
          return;
        }
      } catch {}
    }
    map.setView(MAP_CENTER, MAP_DEFAULT_ZOOM);
  };

  return (
    <div className={`relative w-full ${heightClass} rounded-xl overflow-hidden border border-slate-200 dark:border-slate-800 bg-slate-100 dark:bg-[#070b14]`}>
      <div ref={containerRef} className="w-full h-full" />

      {/* Top-Left Layer Mode Control */}
      <div className="absolute top-3 left-3 z-[400] flex items-center">
        <button
          onClick={toggleTileMode}
          className="bg-white/95 dark:bg-[#111827]/95 hover:bg-slate-50 dark:hover:bg-slate-800 text-slate-800 dark:text-slate-100 border border-[#d6c2ab] dark:border-[#4a3728] backdrop-blur-md px-3 py-1.5 rounded-lg text-xs font-semibold inline-flex items-center gap-1.5 shadow-sm transition whitespace-nowrap"
          title="Toggle Satellite / Street Map"
        >
          <Layers className="w-3.5 h-3.5 text-blue-600 dark:text-sky-400 shrink-0" />
          <span>{tileMode === 'satellite' ? 'Satellite' : 'Street Map'}</span>
        </button>
      </div>

      {/* Top-Right Zoom & Recenter Toolbar */}
      <div className="absolute top-3 right-3 z-[400] inline-flex items-center bg-white/95 dark:bg-[#111827]/95 border border-[#d6c2ab] dark:border-[#4a3728] backdrop-blur-md rounded-lg shadow-sm divide-x divide-slate-200 dark:divide-slate-700 overflow-hidden">
        <button
          onClick={() => mapRef.current?.zoomIn()}
          className="p-2 text-slate-700 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800 transition"
          title="Zoom In"
          aria-label="Zoom In"
        >
          <Plus className="w-3.5 h-3.5" />
        </button>
        <button
          onClick={() => mapRef.current?.zoomOut()}
          className="p-2 text-slate-700 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800 transition"
          title="Zoom Out"
          aria-label="Zoom Out"
        >
          <Minus className="w-3.5 h-3.5" />
        </button>
        <button
          onClick={recenter}
          className="p-2 text-blue-600 dark:text-sky-400 hover:bg-slate-100 dark:hover:bg-slate-800 transition"
          title="Fit Parcel Bounds"
          aria-label="Fit Parcel Bounds"
        >
          <Crosshair className="w-3.5 h-3.5" />
        </button>
      </div>

      {/* Survey Vertex Capture Banner */}
      {isDrawing && (
        <div className="absolute bottom-3 left-1/2 -translate-x-1/2 z-[400] bg-white/95 dark:bg-[#111827]/95 border border-yellow-500/70 backdrop-blur-md px-3.5 py-2 rounded-lg shadow-lg text-xs text-slate-900 dark:text-slate-100 inline-flex items-center gap-2.5 max-w-[92%]">
          <Crosshair className="w-3.5 h-3.5 text-blue-600 dark:text-sky-400 shrink-0" />
          <span className="font-medium tabular-nums truncate">
            {drawnCount < 4
              ? `Survey Mode · Click 4 parcel corners on map (${drawnCount}/4)`
              : '4 survey vertices captured · Complete registration form below'}
          </span>
          {drawnCount > 0 && (
            <button
              onClick={() => {
                drawnPointsRef.current = [];
                setDrawnCount(0);
                layersRef.current.drawGroup?.clearLayers();
                onDrawingReset?.();
              }}
              className="text-xs text-red-600 dark:text-red-400 hover:underline font-mono font-semibold shrink-0"
            >
              Reset
            </button>
          )}
        </div>
      )}
    </div>
  );
};
