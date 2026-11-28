// Static valley data and helpers shared by the map and the panel.

export const LANDMARKS = [
  { id: 'dharahara', name: 'Dharahara', kind: 'Tower', coords: [85.3121, 27.7005], pitch: 68, bearing: -20 },
  { id: 'thamel', name: 'Thamel', kind: 'Market district', coords: [85.312, 27.715], pitch: 70, bearing: 30 },
  { id: 'swayambhu', name: 'Swayambhunath', kind: 'Stupa', coords: [85.2903, 27.7149], pitch: 62, bearing: 60, zoom: 16.8 },
  { id: 'boudha', name: 'Boudhanath', kind: 'Stupa', coords: [85.362, 27.7215], pitch: 60, bearing: 0, zoom: 17.2 },
  { id: 'pashupati', name: 'Pashupatinath', kind: 'Temple', coords: [85.3488, 27.7104], pitch: 66, bearing: -40, zoom: 16.8 },
  { id: 'patan', name: 'Patan Durbar', kind: 'Durbar square', coords: [85.325, 27.6744], pitch: 65, bearing: -15 },
  { id: 'bhaktapur', name: 'Bhaktapur', kind: 'Durbar square', coords: [85.428, 27.672], pitch: 68, bearing: 10 }
];

export const VALLEY_VIEW = { center: [85.33, 27.69], zoom: 11.6, pitch: 58, bearing: -12 };

export const KATHMANDU = { lat: 27.7172, lng: 85.324 };

// Air-quality sample points around the valley.
export const AQI_NODES = [
  { id: 'ratnapark', name: 'Ratna Park', lat: 27.705, lng: 85.315 },
  { id: 'pulchowk', name: 'Pulchowk', lat: 27.678, lng: 85.32 },
  { id: 'tia', name: 'TIA Airport', lat: 27.696, lng: 85.358 },
  { id: 'bhaktapur', name: 'Bhaktapur', lat: 27.672, lng: 85.428 },
  { id: 'kirtipur', name: 'Kirtipur', lat: 27.678, lng: 85.277 },
  { id: 'budhanilkantha', name: 'Budhanilkantha', lat: 27.765, lng: 85.365 }
];

export const AQI_BANDS = [
  { max: 50, label: 'Good', color: '#22c55e' },
  { max: 100, label: 'Moderate', color: '#eab308' },
  { max: 150, label: 'Unhealthy for sensitive groups', short: 'Sensitive', color: '#f97316' },
  { max: 200, label: 'Unhealthy', color: '#ef4444' },
  { max: 300, label: 'Very unhealthy', short: 'Very unhealthy', color: '#a855f7' },
  { max: Infinity, label: 'Hazardous', color: '#9f1239' }
];

export function aqiBand(aqi) {
  if (aqi == null) return { label: 'Unknown', color: '#94a3b8' };
  return AQI_BANDS.find((b) => aqi <= b.max);
}

// Open-Meteo WMO weather codes, grouped
export function weatherLabel(code, isDay = true) {
  if (code == null) return { icon: '·', text: '—' };
  if (code === 0) return { icon: isDay ? '☀️' : '🌙', text: 'Clear' };
  if (code <= 3) return { icon: isDay ? '⛅' : '☁️', text: code === 3 ? 'Overcast' : 'Partly cloudy' };
  if (code <= 48) return { icon: '🌫️', text: 'Fog' };
  if (code <= 57) return { icon: '🌦️', text: 'Drizzle' };
  if (code <= 67) return { icon: '🌧️', text: 'Rain' };
  if (code <= 77) return { icon: '❄️', text: 'Snow' };
  if (code <= 82) return { icon: '🌦️', text: 'Showers' };
  return { icon: '⛈️', text: 'Thunderstorm' };
}
