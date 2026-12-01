// Edge Function "file-chat": foto o PDF nella chat laboratorio ↔ studio / medico, da aprire UNA volta sola.
//  - carica (multipart: canale, file): controlla che chi scrive veda il canale, salva il file nell'archivio privato
//    «chat-file» e crea il messaggio (con le regole del database, come i messaggi normali).
//  - apri (JSON: id): solo la controparte (non chi l'ha mandato, non l'amministratore). Il primo che lo apre lo riceve,
//    il file viene cancellato dall'archivio e nel messaggio resta «aperto il …».
import { createClient } from "npm:@supabase/supabase-js@2";

const URL_ = Deno.env.get("SUPABASE_URL")!, ANON = Deno.env.get("SUPABASE_ANON_KEY")!;
const admin = createClient(URL_, Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!, { auth: { persistSession: false } });
const CORS = { "Access-Control-Allow-Origin": "*", "Access-Control-Allow-Headers": "authorization, apikey, content-type", "Access-Control-Allow-Methods": "POST, OPTIONS" };
const err = (s: number, m: string) => Response.json({ error: m }, { status: s, headers: CORS });
const TIPI: Record<string, string> = { "image/jpeg": "jpg", "image/png": "png", "image/webp": "webp", "image/heic": "heic", "image/heif": "heif", "application/pdf": "pdf" };
const MAX = 15 * 1024 * 1024;

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: CORS });
  if (req.method !== "POST") return err(405, "no");
  const auth = req.headers.get("Authorization") || "";
  const utente = createClient(URL_, ANON, { global: { headers: { Authorization: auth } }, auth: { persistSession: false } });
  const { data: { user } } = await utente.auth.getUser();
  if (!user) return err(401, "Accesso richiesto.");
  const { data: ruolo } = await utente.rpc("mio_ruolo");
  if (!["LABORATORIO", "STUDIO", "MEDICO"].includes(String(ruolo))) return err(403, "Non puoi usare i file in chat.");

  const azione = new URL(req.url).searchParams.get("azione");
  if (azione === "carica") {
    const fd = await req.formData();
    const canale = String(fd.get("canale") || ""), f = fd.get("file");
    if (!(f instanceof File)) return err(400, "Manca il file.");
    const ext = TIPI[f.type]; if (!ext) return err(400, "Puoi mandare solo foto o PDF.");
    if (f.size > MAX) return err(400, "Il file è troppo grande (massimo 15 MB).");
    // il contenuto deve essere davvero una foto o un PDF (non basta il tipo dichiarato dal telefono)
    const t = new Uint8Array(await f.slice(0, 12).arrayBuffer()), asc = (a: number, b: number) => String.fromCharCode(...t.slice(a, b));
    const vero = ext === "pdf" ? asc(0, 4) === "%PDF" : ext === "jpg" ? t[0] === 0xff && t[1] === 0xd8 && t[2] === 0xff
      : ext === "png" ? t[0] === 0x89 && asc(1, 4) === "PNG" : ext === "webp" ? asc(0, 4) === "RIFF" && asc(8, 12) === "WEBP" : asc(4, 8) === "ftyp";
    if (!vero) return err(400, "Il file non sembra una foto o un PDF.");
    const { data: c } = await utente.from("canali_chat").select("id").eq("id", canale).maybeSingle();
    if (!c) return err(403, "Canale non trovato.");
    const path = `${canale}/${crypto.randomUUID()}.${ext}`;
    const { error: eu } = await admin.storage.from("chat-file").upload(path, f, { contentType: f.type });
    if (eu) return err(500, "Caricamento non riuscito.");
    const isLab = ruolo === "LABORATORIO", nome = String(f.name || "file").slice(0, 150);
    const { data: m, error: em } = await utente.from("messaggi").insert({
      canale_id: canale, mittente_id: user.id, mittente_ruolo: ruolo, testo: `📎 ${ext === "pdf" ? "PDF" : "Foto"}: ${nome} (si apre una volta)`,
      letto_da_lab: isLab, letto_da_controparte: !isLab, file_path: path, file_nome: nome, file_tipo: f.type, file_dim: f.size,
    }).select("id").single();
    if (em) { await admin.storage.from("chat-file").remove([path]); return err(400, "Messaggio non inviato."); }
    return Response.json({ id: m.id }, { headers: CORS });
  }
  if (azione === "apri") {
    const { id } = await req.json().catch(() => ({}));
    const { data: m } = await utente.from("messaggi").select("id, canale_id, mittente_ruolo, file_path, file_tipo, file_nome, file_aperto_il").eq("id", String(id || "")).maybeSingle();
    if (!m || !m.file_nome) return err(404, "File non trovato.");
    if (m.mittente_ruolo === ruolo) return err(403, "Il file lo apre solo chi lo riceve.");
    if (m.file_aperto_il || !m.file_path) return err(410, "Il file è già stato aperto ed è stato cancellato.");
    // il file deve stare nella cartella del suo canale (così un messaggio ritoccato non apre file di altre chat)
    if (!m.file_path.startsWith(`${m.canale_id}/`) || m.file_path.includes("..")) return err(403, "File non valido.");
    const { data: blob, error: ed } = await admin.storage.from("chat-file").download(m.file_path);
    if (ed || !blob) return err(500, "File non disponibile.");
    // solo il primo che lo apre: se nel frattempo l'ha aperto un altro, non si consegna
    const { data: ok } = await admin.from("messaggi").update({ file_aperto_il: new Date().toISOString(), file_aperto_da: user.id, file_path: null })
      .eq("id", m.id).is("file_aperto_il", null).select("id");
    if (!ok?.length) return err(410, "Il file è già stato aperto ed è stato cancellato.");
    await admin.storage.from("chat-file").remove([m.file_path]);
    return new Response(blob, { headers: { ...CORS, "Content-Type": m.file_tipo || "application/octet-stream", "Cache-Control": "no-store" } });
  }
  return err(400, "Azione non valida.");
});
