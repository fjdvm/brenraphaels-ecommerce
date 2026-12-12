"use client";

import "leaflet/dist/leaflet.css";

import type { LayerGroup, Map as LeafletMap } from "leaflet";
import { useEffect, useRef } from "react";

import type { RoadRoute, RoutePoint } from "@/lib/couriers/route";

const tileUrl = "https://tile.openstreetmap.org/{z}/{x}/{y}.png";
const tileAttribution = '&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a>';
const dot = (color: string, size = 18) =>
  `<span style="display:block;width:${size}px;height:${size}px;border-radius:9999px;background:${color};border:3px solid #fff;box-shadow:0 1px 4px rgba(0,0,0,.4)"></span>`;

/**
 * The delivery on a map: the shop, the drop-off, the rider's last reported position, and the route between them. A road
 * route is a solid line; a route that could not be read from the roads is dashed (the page says it is approximate). Built
 * from what the page passes; it never fetches anything itself.
 */
export function RouteMap({ shop, dropOff, rider, route, title }: {
  shop: RoutePoint; dropOff: RoutePoint | null; rider: RoutePoint | null; route: RoadRoute | null; title: string;
}) {
  const containerRef = useRef<HTMLDivElement>(null);
  const mapRef = useRef<LeafletMap | null>(null);
  const layerRef = useRef<LayerGroup | null>(null);

  useEffect(() => {
    let cancelled = false;
    let map: LeafletMap | undefined;
    void import("leaflet").then((L) => {
      if (cancelled || !containerRef.current) return;
      map = L.map(containerRef.current, { scrollWheelZoom: false }).setView([shop.lat, shop.lng], 13);
      L.tileLayer(tileUrl, { attribution: tileAttribution, maxZoom: 19 }).addTo(map);
      mapRef.current = map;
      layerRef.current = L.layerGroup().addTo(map);
      draw(L);
    });
    return () => {
      cancelled = true;
      map?.remove();
      mapRef.current = null;
      layerRef.current = null;
    };
    // The map is built once; new points are drawn below.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  function draw(L: typeof import("leaflet")) {
    const map = mapRef.current;
    const layer = layerRef.current;
    if (!map || !layer) return;
    layer.clearLayers();
    const bounds: [number, number][] = [[shop.lat, shop.lng]];
    L.marker([shop.lat, shop.lng], { title: "Bren Raphael's", icon: L.divIcon({ html: dot("#4a2373"), className: "", iconSize: [18, 18], iconAnchor: [9, 9] }) })
      .bindTooltip("Bren Raphael's").addTo(layer);
    if (dropOff) {
      L.marker([dropOff.lat, dropOff.lng], { title: "Drop-off", icon: L.divIcon({ html: dot("#e4572e"), className: "", iconSize: [18, 18], iconAnchor: [9, 9] }) })
        .bindTooltip("Drop-off").addTo(layer);
      bounds.push([dropOff.lat, dropOff.lng]);
    }
    if (rider) {
      L.marker([rider.lat, rider.lng], { title: "Rider", icon: L.divIcon({ html: dot("#1f9d55", 22), className: "", iconSize: [22, 22], iconAnchor: [11, 11] }) })
        .bindTooltip("Rider").addTo(layer);
      bounds.push([rider.lat, rider.lng]);
    }
    if (route && route.line.length > 1) {
      L.polyline(route.line, { color: "#4a2373", weight: route.approximate ? 3 : 5, opacity: 0.8, ...(route.approximate ? { dashArray: "8 8" } : {}) }).addTo(layer);
      bounds.push(...route.line);
    }
    if (bounds.length > 1) map.fitBounds(bounds, { padding: [32, 32] });
  }

  useEffect(() => {
    if (!mapRef.current) return;
    void import("leaflet").then(draw);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [shop.lat, shop.lng, dropOff?.lat, dropOff?.lng, rider?.lat, rider?.lng, route]);

  return <div ref={containerRef} role="img" aria-label={title} className="relative isolate z-0 h-[420px] w-full border border-line bg-white lg:h-[calc(100dvh-300px)] lg:min-h-[480px]" />;
}
