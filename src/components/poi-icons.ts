import { brandStyle } from "@/lib/pois";

/** térképikon rajzolása: benzinkút = márkaszínű tábla a rövidítéssel, traffipax = sebességkorlátozó tábla */
export function poiImage(id: string): ImageData | null {
  const [kind, a, b] = id.split(":");
  const c = document.createElement("canvas");
  const R = 2;
  if (kind === "fuel") {
    const st = brandStyle(a ?? "");
    const w = 46 * R, h = 26 * R;
    c.width = w; c.height = h + 6 * R;
    const g = c.getContext("2d")!;
    g.fillStyle = "#000";
    g.fillRect(3 * R, 3 * R, w - 3 * R, h - 3 * R);
    g.fillStyle = st.bg;
    g.fillRect(0, 0, w - 3 * R, h - 3 * R);
    g.lineWidth = 2 * R; g.strokeStyle = "#000";
    g.strokeRect(R, R, w - 5 * R, h - 5 * R);
    g.fillStyle = st.fg;
    g.font = `900 ${st.code.length > 2 ? 11 * R : 13 * R}px system-ui, -apple-system, "Segoe UI", sans-serif`;
    g.textAlign = "center"; g.textBaseline = "middle";
    g.fillText(st.code, (w - 3 * R) / 2, (h - 3 * R) / 2 + R * 0.5);
    return g.getImageData(0, 0, c.width, c.height);
  }
  if (kind === "fav") {
    // saját kút: márkaszínű tábla neonzöld kerettel és csillaggal
    const st = brandStyle(a ?? "");
    const w = 62 * R, h = 32 * R;
    c.width = w; c.height = h;
    const g = c.getContext("2d")!;
    g.fillStyle = "#000"; g.fillRect(3 * R, 3 * R, w - 3 * R, h - 3 * R);
    g.fillStyle = "#00ff9d"; g.fillRect(0, 0, w - 3 * R, h - 3 * R);
    g.lineWidth = 2 * R; g.strokeStyle = "#000"; g.strokeRect(R, R, w - 5 * R, h - 5 * R);
    g.fillStyle = "#000"; g.textAlign = "center"; g.textBaseline = "middle";
    g.font = `900 ${14 * R}px system-ui, -apple-system, "Segoe UI", sans-serif`;
    g.fillText("★", 11 * R, (h - 3 * R) / 2 + R * 0.5);
    g.fillStyle = st.bg; g.fillRect(20 * R, 4 * R, w - 27 * R, h - 11 * R);
    g.lineWidth = 1.5 * R; g.strokeRect(20 * R, 4 * R, w - 27 * R, h - 11 * R);
    g.fillStyle = st.fg;
    g.font = `900 ${st.code.length > 2 ? 11 * R : 13 * R}px system-ui, -apple-system, "Segoe UI", sans-serif`;
    g.fillText(st.code, 20 * R + (w - 27 * R) / 2, (h - 3 * R) / 2 + R * 0.5);
    return g.getImageData(0, 0, c.width, c.height);
  }
  if (kind === "cluster") {
    // összevont kutak: a darabszám fekete négyzetben (a méret a nagyságrenddel nő)
    const n = Number(a) || 0;
    const text = n >= 10000 ? `${Math.round(n / 1000)}e` : n >= 1000 ? `${(n / 1000).toFixed(1).replace(".", ",")}e` : String(n);
    const d = (n >= 1000 ? 44 : n >= 100 ? 37 : n >= 10 ? 30 : 25) * R;
    c.width = d; c.height = d;
    const g = c.getContext("2d")!;
    g.fillStyle = "rgba(0,0,0,.85)"; g.fillRect(0, 0, d, d);
    g.lineWidth = 2 * R; g.strokeStyle = "#fff"; g.strokeRect(R, R, d - 2 * R, d - 2 * R);
    g.fillStyle = "#fff"; g.textAlign = "center"; g.textBaseline = "middle";
    g.font = `800 ${12 * R}px system-ui, -apple-system, "Segoe UI", sans-serif`;
    g.fillText(text, d / 2, d / 2 + R * 0.5);
    return g.getImageData(0, 0, c.width, c.height);
  }
  if (kind === "park") {
    const d = 24 * R;
    c.width = d + 3 * R; c.height = d + 3 * R;
    const g = c.getContext("2d")!;
    g.fillStyle = "#000"; g.fillRect(3 * R, 3 * R, d, d);
    g.fillStyle = a === "rest" ? "#16a34a" : a === "services" ? "#ea580c" : "#1d4ed8"; g.fillRect(0, 0, d, d);
    g.lineWidth = 2 * R; g.strokeStyle = "#000"; g.strokeRect(R, R, d - 2 * R, d - 2 * R);
    g.fillStyle = "#fff"; g.textAlign = "center"; g.textBaseline = "middle";
    g.font = `900 ${15 * R}px system-ui, -apple-system, "Segoe UI", sans-serif`;
    g.fillText("P", d / 2, d / 2 + R);
    return g.getImageData(0, 0, c.width, c.height);
  }
  if (kind === "wx") {
    // időjárás-címke: ikon + hőmérséklet; figyelmeztetésnél piros keret
    const w = 62 * R, h = 28 * R;
    c.width = w + 3 * R; c.height = h + 3 * R;
    const g = c.getContext("2d")!;
    const warn = id.endsWith(":1");
    g.fillStyle = "#000"; g.fillRect(3 * R, 3 * R, w, h);
    g.fillStyle = warn ? "#fef2f2" : "#fff"; g.fillRect(0, 0, w, h);
    g.lineWidth = 2 * R; g.strokeStyle = warn ? "#dc2626" : "#000"; g.strokeRect(R, R, w - 2 * R, h - 2 * R);
    g.textBaseline = "middle";
    g.font = `${15 * R}px "Apple Color Emoji", "Segoe UI Emoji", "Noto Color Emoji", sans-serif`;
    g.textAlign = "center"; g.fillText(a ?? "", 15 * R, h / 2 + R);
    g.fillStyle = "#000"; g.font = `900 ${12.5 * R}px system-ui, -apple-system, "Segoe UI", sans-serif`;
    g.fillText(`${b}°`, 42 * R, h / 2 + R);
    return g.getImageData(0, 0, c.width, c.height);
  }
  if (kind === "cam") {
    const d = 30 * R;
    c.width = d; c.height = d;
    const g = c.getContext("2d")!;
    g.beginPath(); g.arc(d / 2, d / 2, d / 2 - R, 0, Math.PI * 2); g.fillStyle = "#fff"; g.fill();
    g.lineWidth = 4.5 * R; g.strokeStyle = b === "1" ? "#7c3aed" : "#dc2626"; g.stroke();
    g.beginPath(); g.arc(d / 2, d / 2, d / 2 - R * 0.6, 0, Math.PI * 2); g.lineWidth = R; g.strokeStyle = "#000"; g.stroke();
    g.fillStyle = "#000"; g.textAlign = "center"; g.textBaseline = "middle";
    const v = a && a !== "0" ? a : "";
    g.font = `900 ${v.length > 2 ? 10 * R : v ? 12 * R : 11 * R}px system-ui, -apple-system, "Segoe UI", sans-serif`;
    g.fillText(v || "TP", d / 2, d / 2 + R * 0.5);
    return g.getImageData(0, 0, c.width, c.height);
  }
  return null;
}
