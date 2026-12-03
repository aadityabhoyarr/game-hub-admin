import React, { useEffect, useRef } from "react";
import L from "leaflet";
import "leaflet.markercluster";

export interface GeoMapPoint {
  id: string;
  lat: number;
  lng: number;
  city: string;
  country: string;
  playerId: string;
  deviceModel: string;
  subtitle?: string;
}

interface GeoClusterMapProps {
  points: GeoMapPoint[];
  mode: "pulse" | "cluster";
  heightClassName?: string;
}

function escapeHtml(text: string): string {
  return text
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

export const GeoClusterMap: React.FC<GeoClusterMapProps> = ({
  points,
  mode,
  heightClassName = "h-[420px]",
}) => {
  const containerRef = useRef<HTMLDivElement | null>(null);
  const mapRef = useRef<L.Map | null>(null);
  const layerGroupRef = useRef<L.LayerGroup | null>(null);

  useEffect(() => {
    if (!containerRef.current || mapRef.current) return;

    const map = L.map(containerRef.current, {
      center: [20, 10],
      zoom: 2,
      minZoom: 2,
      maxZoom: 12,
      worldCopyJump: true,
    });

    L.tileLayer("https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png", {
      attribution: '&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a>',
      maxZoom: 18,
    }).addTo(map);

    mapRef.current = map;

    return () => {
      map.remove();
      mapRef.current = null;
      layerGroupRef.current = null;
    };
  }, []);

  useEffect(() => {
    const map = mapRef.current;
    if (!map) return;

    if (layerGroupRef.current) {
      map.removeLayer(layerGroupRef.current);
      layerGroupRef.current = null;
    }

    if (mode === "cluster") {
      // Group exact rounded city coordinates into city clusters with count + sample players.
      const cityGroups = new Map<string, { lat: number; lng: number; city: string; country: string; items: GeoMapPoint[] }>();
      for (const p of points) {
        const key = `${p.country}:${p.city}:${p.lat.toFixed(2)},${p.lng.toFixed(2)}`;
        const existing = cityGroups.get(key);
        if (existing) {
          existing.items.push(p);
        } else {
          cityGroups.set(key, { lat: p.lat, lng: p.lng, city: p.city, country: p.country, items: [p] });
        }
      }

      const clusterGroup = L.markerClusterGroup({
        maxClusterRadius: 42,
        spiderfyOnMaxZoom: true,
        showCoverageOnHover: false,
      });

      for (const group of cityGroups.values()) {
        const count = group.items.length;
        const size = Math.min(44, 24 + Math.round(Math.log2(count + 1) * 6));
        const icon = L.divIcon({
          className: "",
          html: `<div style="width:${size}px;height:${size}px;border-radius:9999px;background:rgba(99,102,241,0.88);border:2px solid #c7d2fe;color:#ffffff;display:flex;align-items:center;justify-content:center;font-size:12px;font-weight:700;box-shadow:0 0 12px rgba(99,102,241,0.6)">${count}</div>`,
          iconSize: [size, size],
          iconAnchor: [size / 2, size / 2],
        });

        const sampleList = group.items
          .slice(0, 8)
          .map(
            (item) =>
              `<li><code>${escapeHtml(item.playerId.slice(0, 6))}</code> · ${escapeHtml(item.deviceModel)}${
                item.subtitle ? ` (${escapeHtml(item.subtitle)})` : ""
              }</li>`
          )
          .join("");
        const moreNote =
          group.items.length > 8 ? `<div style="margin-top:4px;opacity:0.7">+${group.items.length - 8} more</div>` : "";

        const marker = L.marker([group.lat, group.lng], { icon }).bindPopup(
          `<div style="min-width:190px">
            <div style="font-weight:700;margin-bottom:4px">${escapeHtml(group.city)}, ${escapeHtml(group.country)} (${count})</div>
            <div style="font-size:11px;opacity:0.75;margin-bottom:6px">Approximate location (city level)</div>
            <ul style="font-size:11px;padding-left:14px;margin:0">${sampleList}</ul>
            ${moreNote}
          </div>`
        );

        clusterGroup.addLayer(marker);
      }

      map.addLayer(clusterGroup);
      layerGroupRef.current = clusterGroup;
    } else {
      const layer = L.layerGroup();
      for (const p of points) {
        const pulseIcon = L.divIcon({
          className: "",
          html: `<div class="online-pulse-marker"></div>`,
          iconSize: [14, 14],
          iconAnchor: [7, 7],
        });

        const marker = L.marker([p.lat, p.lng], { icon: pulseIcon }).bindPopup(
          `<div style="min-width:170px">
            <div style="font-weight:700">${escapeHtml(p.city)}, ${escapeHtml(p.country)}</div>
            <div style="font-size:11px;margin-top:2px">Player: <code>${escapeHtml(p.playerId.slice(0, 8))}</code></div>
            <div style="font-size:11px">Device: ${escapeHtml(p.deviceModel)}</div>
            ${p.subtitle ? `<div style="font-size:11px;opacity:0.8">${escapeHtml(p.subtitle)}</div>` : ""}
          </div>`
        );
        layer.addLayer(marker);
      }

      map.addLayer(layer);
      layerGroupRef.current = layer;
    }
  }, [points, mode]);

  return (
    <div className="relative overflow-hidden rounded-xl border border-slate-800 bg-slate-900">
      <div ref={containerRef} className={`leaflet-dark-tiles w-full ${heightClassName}`} />
      <div className="pointer-events-none absolute bottom-2 left-2 z-[500] rounded-md border border-slate-700/80 bg-slate-950/85 px-2.5 py-1 text-[11px] text-slate-300 backdrop-blur">
        Approximate location (city level)
      </div>
    </div>
  );
};
