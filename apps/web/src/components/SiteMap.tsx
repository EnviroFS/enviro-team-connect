'use client';

import 'leaflet/dist/leaflet.css';
import type * as L from 'leaflet';
import { useEffect, useRef } from 'react';

const CANBERRA: [number, number] = [-35.2809, 149.13];

export interface MapPoint {
  id: string;
  name: string;
  lat: number;
  lng: number;
  radius: number;
  colour?: string;
}

interface Props {
  /** Editable single site: pin plus geofence circle. */
  value?: { lat: number | null; lng: number | null; radius: number };
  onChange?: (lat: number, lng: number) => void;
  /** Read-only overview of many sites. */
  points?: MapPoint[];
  onPointClick?: (id: string) => void;
  height?: number;
}

/** OpenStreetMap map. Click or drag the pin to place a site; the green circle is its clock-on boundary. */
export function SiteMap({ value, onChange, points, onPointClick, height = 360 }: Props) {
  const el = useRef<HTMLDivElement>(null);
  const map = useRef<L.Map | null>(null);
  const leaflet = useRef<typeof L | null>(null);
  const layer = useRef<L.LayerGroup | null>(null);
  const onChangeRef = useRef(onChange);
  onChangeRef.current = onChange;

  useEffect(() => {
    let cancelled = false;
    void import('leaflet').then((mod) => {
      if (cancelled || !el.current || map.current) return;
      const Lf = (mod as unknown as { default?: typeof L }).default ?? (mod as unknown as typeof L);
      leaflet.current = Lf;
      const m = Lf.map(el.current, { scrollWheelZoom: false }).setView(CANBERRA, 11);
      Lf.tileLayer('https://tile.openstreetmap.org/{z}/{x}/{y}.png', {
        maxZoom: 19,
        attribution: '&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a> contributors',
      }).addTo(m);
      if (onChangeRef.current) m.on('click', (e: L.LeafletMouseEvent) => onChangeRef.current?.(e.latlng.lat, e.latlng.lng));
      layer.current = Lf.layerGroup().addTo(m);
      map.current = m;
      draw();
    });
    return () => {
      cancelled = true;
      map.current?.remove();
      map.current = null;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  function draw() {
    const Lf = leaflet.current;
    const m = map.current;
    const g = layer.current;
    if (!Lf || !m || !g) return;
    g.clearLayers();
    const pinIcon = (colour: string) =>
      Lf.divIcon({
        className: '',
        html: `<div style="width:18px;height:18px;border-radius:50%;background:${colour};border:3px solid #fff;box-shadow:0 1px 4px rgba(0,0,0,.4)"></div>`,
        iconSize: [18, 18],
        iconAnchor: [9, 9],
      });

    if (value) {
      if (value.lat != null && value.lng != null) {
        const ll: [number, number] = [value.lat, value.lng];
        Lf.circle(ll, { radius: value.radius, color: '#396032', fillColor: '#B6DEC3', fillOpacity: 0.35, weight: 2 }).addTo(g);
        const marker = Lf.marker(ll, { draggable: Boolean(onChangeRef.current), icon: pinIcon('#396032') }).addTo(g);
        marker.on('dragend', () => {
          const p = marker.getLatLng();
          onChangeRef.current?.(p.lat, p.lng);
        });
        if (!m.getBounds().contains(ll) || m.getZoom() < 15) m.setView(ll, 17);
      }
    }
    if (points?.length) {
      const bounds = Lf.latLngBounds([]);
      for (const p of points) {
        const ll: [number, number] = [p.lat, p.lng];
        Lf.circle(ll, { radius: p.radius, color: p.colour ?? '#396032', weight: 1, fillOpacity: 0.15 }).addTo(g);
        const mk = Lf.marker(ll, { icon: pinIcon(p.colour ?? '#396032'), title: p.name }).addTo(g);
        mk.bindTooltip(p.name);
        if (onPointClick) mk.on('click', () => onPointClick(p.id));
        bounds.extend(ll);
      }
      m.fitBounds(bounds.pad(0.2), { maxZoom: 15 });
    }
  }

  useEffect(draw);

  return <div ref={el} style={{ height }} className="z-0 w-full overflow-hidden rounded-xl border border-neutral-200" />;
}

/** Finds an Australian address on OpenStreetMap. Low-volume use only, as per their usage policy. */
export async function findAddress(query: string): Promise<{ lat: number; lng: number; label: string } | null> {
  const url = `https://nominatim.openstreetmap.org/search?format=jsonv2&countrycodes=au&limit=1&q=${encodeURIComponent(query)}`;
  const res = await fetch(url, { headers: { Accept: 'application/json' } });
  if (!res.ok) return null;
  const data = (await res.json()) as { lat: string; lon: string; display_name: string }[];
  const hit = data[0];
  return hit ? { lat: Number(hit.lat), lng: Number(hit.lon), label: hit.display_name } : null;
}
