
import "leaflet/dist/leaflet.css";

import { LocateFixed } from "lucide-react";
import type { Map as LeafletMap, Marker } from "leaflet";
import { useEffect, useRef, useState } from "react";

import { Button } from "@/components/ui/button";
import { Spinner } from "@/components/ui/spinner";
import { storeLocation } from "@/lib/site/store-info";

export type Pin = { lat: number; lng: number };

const tileUrl = "https://tile.openstreetmap.org/{z}/{x}/{y}.png";
const tileAttribution = '&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a>';
const pinHtml = '<span style="display:block;width:22px;height:22px;border-radius:9999px;background:#4a2373;border:3px solid #fff;box-shadow:0 1px 4px rgba(0,0,0,.4)"></span>';

/**
 * Where the rider should go. The Customer drags the pin (or taps the map, or uses their location); each move is a user action
 * that asks for a new quote. When `searchText` changes (another Address was chosen), the map looks it up once on OpenStreetMap
 * and moves there, so the Customer only has to fine-tune.
 */
export function DeliveryPinMap({ pin, onPinChange, searchText }: { pin: Pin | null; onPinChange: (pin: Pin) => void; searchText?: string }) {
  const containerRef = useRef<HTMLDivElement>(null);
  const mapRef = useRef<LeafletMap | null>(null);
  const markerRef = useRef<Marker | null>(null);
  const changeRef = useRef(onPinChange);
  const [message, setMessage] = useState<string>();
  const [locating, setLocating] = useState(false);
  useEffect(() => { changeRef.current = onPinChange; }, [onPinChange]);

  useEffect(() => {
    let cancelled = false;
    let map: LeafletMap | undefined;
    void import("leaflet").then((L) => {
      if (cancelled || !containerRef.current) return;
      const start = pin ?? storeLocation;
      map = L.map(containerRef.current, { scrollWheelZoom: false }).setView([start.lat, start.lng], pin ? 17 : 13);
      L.tileLayer(tileUrl, { attribution: tileAttribution, maxZoom: 19 }).addTo(map);
      const marker = L.marker([start.lat, start.lng], {
        draggable: true,
        keyboard: true,
        title: "Delivery spot",
        icon: L.divIcon({ html: pinHtml, className: "", iconSize: [22, 22], iconAnchor: [11, 11] }),
      }).addTo(map);
      marker.on("dragend", () => {
        const { lat, lng } = marker.getLatLng();
        changeRef.current({ lat, lng });
      });
      map.on("click", (event) => {
        marker.setLatLng(event.latlng);
        changeRef.current({ lat: event.latlng.lat, lng: event.latlng.lng });
      });
      mapRef.current = map;
      markerRef.current = marker;
    });
    return () => {
      cancelled = true;
      map?.remove();
      mapRef.current = null;
      markerRef.current = null;
    };
    // The map is built once; later pins move the marker below.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  function moveTo(next: Pin, zoom = 17) {
    markerRef.current?.setLatLng([next.lat, next.lng]);
    mapRef.current?.setView([next.lat, next.lng], zoom);
    changeRef.current(next);
  }

  // One lookup per chosen Address, never repeated on its own.
  useEffect(() => {
    if (!searchText) return;
    const controller = new AbortController();
    const url = `https://nominatim.openstreetmap.org/search?format=json&limit=1&countrycodes=ph&q=${encodeURIComponent(searchText)}`;
    fetch(url, { signal: controller.signal, headers: { Accept: "application/json" } })
      .then((response) => response.ok ? response.json() as Promise<{ lat: string; lon: string }[]> : [])
      .then((found) => {
        const first = found[0];
        if (first) {
          setMessage("We placed the pin near your Address. Drag it to your exact door.");
          moveTo({ lat: Number(first.lat), lng: Number(first.lon) }, 16);
        } else setMessage("Drag the pin to your exact delivery spot.");
      })
      .catch(() => { if (!controller.signal.aborted) setMessage("Drag the pin to your exact delivery spot."); });
    return () => controller.abort();
  }, [searchText]);

  function locateMe() {
    if (!navigator.geolocation) { setMessage("Your browser can't share its location. Drag the pin instead."); return; }
    setLocating(true);
    navigator.geolocation.getCurrentPosition(
      ({ coords }) => { setLocating(false); setMessage(undefined); moveTo({ lat: coords.latitude, lng: coords.longitude }); },
      () => { setLocating(false); setMessage("We couldn't find your location. Drag the pin instead."); },
      { enableHighAccuracy: true, timeout: 15_000 },
    );
  }

  return (
    <div className="flex flex-col gap-3">
      <div className="relative isolate h-[300px] overflow-hidden border border-line bg-lavender-soft">
        <div aria-label="Map: drag the pin to your delivery spot" className="absolute inset-0 z-0" ref={containerRef} role="region" />
      </div>
      <div className="flex flex-wrap items-center justify-between gap-3">
        <p aria-live="polite" className="min-w-0 flex-1 text-xs leading-normal tracking-[0.35px] text-body">
          {message ?? "Drag the pin, or tap the map, to mark your exact delivery spot."}
        </p>
        <Button aria-busy={locating || undefined} disabled={locating} onClick={locateMe} size="pill-sm" type="button" variant="pill-outline">
          {locating ? <Spinner /> : <LocateFixed aria-hidden className="size-4" />}
          {locating ? "Locating…" : "Choose my location"}
        </Button>
      </div>
    </div>
  );
}
