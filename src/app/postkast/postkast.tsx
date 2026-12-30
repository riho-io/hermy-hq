"use client";

import { useCallback, useEffect, useState } from "react";
import { Check, Copy, Download, Eye, Inbox, Paperclip, RotateCcw, Save, Send } from "lucide-react";
import { Button, EmptyState, Eyebrow, Panel, Pill, Skeleton } from "@/components/ui/kit";

type Item = {
  key: string; ref: string; account: string; sender: string; subject: string;
  summary: string; label: string; draft: string; done: boolean; sent?: "sending" | "sent" | null;
};
type MailFile = { n: number; name: string; size: number; view: string | null };
type Letter = { to: string; sendFrom: string; found: boolean; from?: string; date?: string; text?: string; files?: MailFile[] };
type Reply = { ok: boolean; data: { error?: string; current?: string; learned?: boolean; items?: Item[]; rules?: string; draft_left?: boolean } & Partial<Letter> };

const OFFLINE = "Argo server ei vasta. Lülita Tailscale sisse ja luba brauseril ühenduda kohaliku võrguga.";
const FIELD =
  "w-full resize-y rounded-[10px] border border-[var(--line)] bg-[var(--surface-1)] p-4 text-[16px] md:text-[14px] leading-relaxed text-[var(--text)] outline-none focus:border-[var(--accent)]";

let pass: { url: string; token: string; expires: number } | null = null;

/** Gets a short-lived pass signed by Hermy; returns an error text when that fails. */
async function renew(): Promise<string | null> {
  if (pass && pass.expires * 1000 > Date.now() + 30_000) return null;
  try {
    const res = await fetch("/api/postkast/token", { cache: "no-store" });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) return res.status === 401 ? "Logi Hermysse uuesti sisse." : data.error || "Hermy ei vasta.";
    pass = data;
    return null;
  } catch {
    return "Hermy ei vasta. Proovi uuesti.";
  }
}

/** Calls the Argo server straight from the browser. */
async function argo(path: string, body?: object): Promise<Reply> {
  const error = await renew();
  if (error) return { ok: false, data: { error } };
  try {
    const res = await fetch(pass!.url + path, {
      method: body ? "POST" : "GET",
      headers: { authorization: `Bearer ${pass!.token}`, ...(body && { "content-type": "application/json" }) },
      body: body && JSON.stringify(body),
      credentials: "omit",
      cache: "no-store",
    });
    if (res.status === 401) pass = null;
    return { ok: res.ok, data: await res.json() };
  } catch {
    return { ok: false, data: { error: OFFLINE } };
  }
}

async function argoFile(ref: string, n: number): Promise<Blob | null> {
  if (await renew()) return null;
  try {
    const res = await fetch(`${pass!.url}/api/postkast-file?ref=${encodeURIComponent(ref)}&n=${n}`, {
      headers: { authorization: `Bearer ${pass!.token}` }, credentials: "omit", cache: "no-store",
    });
    return res.ok ? await res.blob() : null;
  } catch {
    return null;
  }
}

const size = (b: number) => (b < 1024 * 1024 ? `${Math.max(1, Math.round(b / 1024))} KB` : `${(b / 1024 / 1024).toFixed(1)} MB`);

function Files({ item, files }: { item: Item; files: MailFile[] }) {
  const [shown, setShown] = useState<{ url: string; file: MailFile } | null>(null);
  const [note, setNote] = useState("");
  useEffect(() => () => { if (shown) URL.revokeObjectURL(shown.url); }, [shown]);

  async function open(file: MailFile, download: boolean) {
    setNote("Laen faili…");
    const blob = await argoFile(item.ref, file.n);
    if (!blob) return setNote("Faili ei õnnestunud laadida.");
    setNote("");
    const url = URL.createObjectURL(blob);
    if (!download) return setShown({ url, file });
    const a = document.createElement("a");
    a.href = url;
    a.download = file.name;
    a.click();
    setTimeout(() => URL.revokeObjectURL(url), 60_000);
  }

  return (
    <div className="mt-3 space-y-2">
      {files.map((f) => (
        <div key={f.n} className="flex flex-wrap items-center gap-2 text-[13px]">
          <Paperclip className="h-3.5 w-3.5 shrink-0 text-[var(--text-3)]" />
          <span className="min-w-0 break-all">{f.name}</span>
          <span className="text-[var(--text-3)]">{size(f.size)}</span>
          {f.view && <Button size="sm" onClick={() => open(f, false)}><Eye className="h-3 w-3" /> Vaata</Button>}
          <Button size="sm" onClick={() => open(f, true)}><Download className="h-3 w-3" /> Laadi alla</Button>
        </div>
      ))}
      <p role="status" className="text-[12.5px] text-[var(--text-2)]">{note}</p>
      {shown && (
        <div>
          <Button size="sm" onClick={() => setShown(null)}>Sulge {shown.file.name}</Button>
          {shown.file.view === "application/pdf" ? (
            <iframe src={shown.url} title={shown.file.name} className="mt-2 h-[70vh] w-full rounded-[10px] border border-[var(--line)]" />
          ) : (
            // eslint-disable-next-line @next/next/no-img-element -- a private blob, the image optimizer must not see it
            <img src={shown.url} alt={shown.file.name} className="mt-2 max-h-[70vh] max-w-full rounded-[10px]" />
          )}
        </div>
      )}
    </div>
  );
}

const SEND_ERRORS: Record<string, string> = {
  already: "Sellele kirjale on Hermyst juba vastatud.",
  unknown: "Ühendus katkes saatmise ajal ja pole teada, kas kiri läks teele. Vaata kausta Saadetud, enne kui uuesti vastad.",
  rejected: "Meiliserver keeldus kirja saatmast. Kiri ei läinud teele.",
  recipient: "Saaja aadress ei klapi. Kirja ei saadetud, laadi leht uuesti.",
  missing: "Mustandit postkastis enam ei ole. Võib-olla oled juba vastanud.",
  answered: "Kaustas Saadetud on sellele kirjale juba vastus.",
};

function Draft({ item, onDone, onDirty }: { item: Item; onDone: (key: string, done: boolean) => void; onDirty: (key: string, dirty: boolean) => void }) {
  const [base, setBase] = useState(item.draft); // what the mailbox should hold now; the server refuses to replace anything else
  const [text, setText] = useState(item.draft);
  const [other, setOther] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [note, setNote] = useState("");
  const [letter, setLetter] = useState<Letter | null>(null);
  const [showLetter, setShowLetter] = useState(false);
  const [confirm, setConfirm] = useState<"" | "ask" | "anyway">("");
  const [sent, setSent] = useState(item.sent ?? null);
  const dirty = !sent && text.trim() !== base.trim();
  useEffect(() => { onDirty(item.key, dirty); }, [item.key, dirty, onDirty]);

  async function save() {
    setBusy(true);
    setNote("Salvestan…");
    const { ok, data } = await argo("/api/postkast-save", { key: item.key, expected: base, text });
    setBusy(false);
    if (ok) {
      setBase(text);
      setNote(data.learned ? "Salvestatud kausta Mustandid. Argo õpib sellest." : "Salvestatud kausta Mustandid, aga Argole õppimiseks salvestada ei õnnestunud.");
    } else if (data.error === "changed") {
      setOther(data.current ?? "");
      setNote("Mustandit on vahepeal meiliprogrammis muudetud. Vali, kumb tekst jääb.");
    } else if (data.error === "gone") {
      setNote("Argo mustandit postkastis ei ole: see on saadetud, kustutatud, meiliprogrammis ümber salvestatud või veel lisamata. Kasuta nuppu Kopeeri.");
    } else setNote(data.error || "Salvestamine ei õnnestunud.");
  }

  async function loadLetter(): Promise<Letter | null> {
    if (letter) return letter;
    setBusy(true);
    setNote("Loen kirja…");
    const { ok, data } = await argo(`/api/postkast-letter?ref=${encodeURIComponent(item.ref)}`);
    setBusy(false);
    setNote(ok ? "" : data.error || "Kirja ei õnnestunud lugeda.");
    if (!ok) return null;
    setLetter(data as Letter);
    return data as Letter;
  }

  async function askSend() {
    if (/\[\s*T[ÄA]PSUSTA/i.test(text)) return setNote("Täida enne saatmist koht [TÄPSUSTA: …].");
    if (await loadLetter()) setConfirm("ask");
  }

  async function send() {
    if (!letter) return;
    setBusy(true);
    setNote("Saadan…");
    const { ok, data } = await argo("/api/postkast-send", { key: item.key, expected: base, text, to: letter.to, missing_ok: confirm === "anyway" });
    setBusy(false);
    setConfirm("");
    if (ok) {
      setSent("sent");
      setNote(data.draft_left ? "Saadetud. Vana mustand jäi kausta Mustandid, kustuta see ise." : "Saadetud.");
    } else if (data.error === "changed") {
      setOther(data.current ?? "");
      setNote("Kirja ei saadetud: mustandit on vahepeal meiliprogrammis muudetud. Vali, kumb tekst jääb.");
    } else if (data.error === "missing" || data.error === "answered") {
      setConfirm("anyway");
      setNote(SEND_ERRORS[data.error]);
    } else {
      if (data.error === "already") setSent("sent");
      if (data.error === "unknown" || data.error === OFFLINE) setSent("sending");
      setNote(data.error === OFFLINE ? SEND_ERRORS.unknown : SEND_ERRORS[data.error ?? ""] || data.error || "Kirja ei saadetud.");
    }
  }

  async function copy() {
    try {
      await navigator.clipboard.writeText(text);
      setNote("Kopeeritud.");
    } catch {
      setNote("Kopeerimine ei õnnestunud, märgi tekst ise.");
    }
  }

  async function toggle() {
    setBusy(true);
    const { ok, data } = await argo("/api/postkast-done", { key: item.key, done: !item.done });
    setBusy(false);
    if (ok) onDone(item.key, !item.done);
    else setNote(data.error || "Ei õnnestunud.");
  }

  return (
    <Panel className="p-5 md:p-6">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="min-w-0">
          <h2 className="break-words text-[17px] font-semibold tracking-[-0.01em]">{item.subject || "(teemata)"}</h2>
          <p className="mt-1 break-words text-[12.5px] text-[var(--text-3)]">
            {[item.sender, item.account, item.label].filter(Boolean).join(" · ")}
          </p>
        </div>
        {sent === "sent" && <Pill tone="up">Saadetud</Pill>}
        {sent === "sending" && <Pill tone="warn">Kontrolli kausta Saadetud</Pill>}
        {dirty && <Pill tone="warn">Salvestamata</Pill>}
      </div>
      {item.summary && <p className="mt-3 text-[14px] text-[var(--text-2)]">{item.summary}</p>}
      {item.ref && (
        <div className="mt-3">
          <Button size="sm" disabled={busy} onClick={async () => { if (showLetter) setShowLetter(false); else if (await loadLetter()) setShowLetter(true); }}>
            {showLetter ? "Peida kliendi kiri" : "Näita kliendi kirja ja faile"}
          </Button>
          {showLetter && letter && (
            <div className="mt-3 border-l-2 border-[var(--line-strong)] pl-4">
              {letter.found ? (
                <>
                  <p className="break-words text-[12.5px] text-[var(--text-3)]">{letter.from} · {letter.date}</p>
                  <div className="mt-2 max-h-[50vh] overflow-auto whitespace-pre-wrap break-words text-[14px] leading-relaxed">{letter.text || "(kirjas ei ole teksti)"}</div>
                  {letter.files && letter.files.length > 0 && <Files item={item} files={letter.files} />}
                </>
              ) : <p className="text-[13px]">Kliendi kirja postkastist ei leitud.</p>}
            </div>
          )}
        </div>
      )}
      <textarea
        className={`${FIELD} mt-4`} rows={10} maxLength={10000} value={text} readOnly={busy || confirm !== "" || !!sent}
        aria-label={`Mustand: ${item.subject}`} onChange={(e) => { setText(e.target.value); setNote(""); }}
      />
      {other !== null && (
        <div className="mt-3">
          <p className="text-[12.5px] text-[var(--text-3)]">Postkastis on praegu see tekst:</p>
          <div className={`${FIELD} mt-2 whitespace-pre-wrap break-words`}>{other}</div>
          <div className="mt-2 flex flex-wrap gap-2">
            <Button onClick={() => { setBase(other); setText(other); setOther(null); setNote(""); }}>Võta postkasti tekst</Button>
            <Button onClick={() => { setBase(other); setOther(null); setNote("Vajuta Salvesta, et Sinu tekst jääks."); }}>Jäta minu tekst</Button>
          </div>
        </div>
      )}
      {confirm && letter && (
        <div role="group" aria-label="Saatmise kinnitus" className="mt-4 rounded-[10px] border border-[var(--warn)] p-4 text-[14px]">
          <p>Saadan ülal oleva teksti:</p>
          <p className="mt-1 break-all"><span className="text-[var(--text-3)]">Kellele:</span> {letter.to}</p>
          <p className="break-all"><span className="text-[var(--text-3)]">Kellelt:</span> {letter.sendFrom}</p>
          <p className="mt-1 text-[var(--text-3)]">
            {letter.found ? "Kliendi kiri läheb vastuse alla kaasa, manused mitte." : "Kliendi kirja ei leitud, saadan ainult Sinu teksti."}
          </p>
          <div className="mt-3 flex flex-wrap gap-2">
            <Button variant="primary" onClick={send} disabled={busy}><Send className="h-3.5 w-3.5" /> {confirm === "anyway" ? "Saada siiski" : "Jah, saada"}</Button>
            <Button onClick={() => { setConfirm(""); setNote(""); }} disabled={busy}>Loobu</Button>
          </div>
        </div>
      )}
      <div className="mt-4 flex flex-wrap items-center gap-2">
        {item.ref && !sent && (
          <Button variant="primary" onClick={askSend} disabled={busy || !text.trim() || other !== null || confirm !== ""}>
            <Send className="h-3.5 w-3.5" /> Saada
          </Button>
        )}
        {item.ref && !sent && (
          <Button onClick={save} disabled={busy || !dirty || !text.trim() || other !== null || confirm !== ""}>
            <Save className="h-3.5 w-3.5" /> Salvesta
          </Button>
        )}
        <Button onClick={copy}><Copy className="h-3.5 w-3.5" /> Kopeeri</Button>
        <Button onClick={toggle} disabled={busy}>
          {item.done ? <RotateCcw className="h-3.5 w-3.5" /> : <Check className="h-3.5 w-3.5" />} {item.done ? "Võta tagasi" : "Tehtud"}
        </Button>
      </div>
      <p role="status" className="mt-2 min-h-[1.25rem] text-[12.5px] text-[var(--text-2)]">{note}</p>
    </Panel>
  );
}

function Rules({ initial }: { initial: string }) {
  const [text, setText] = useState(initial);
  const [note, setNote] = useState("");
  const [busy, setBusy] = useState(false);
  async function save() {
    setBusy(true);
    const { ok, data } = await argo("/api/postkast-rules", { text });
    setBusy(false);
    setNote(ok ? "Salvestatud. Kehtib järgmistele mustanditele." : data.error || "Ei õnnestunud.");
  }
  return (
    <Panel className="p-5 md:p-6">
      <details>
        <summary className="cursor-pointer text-[14px] font-medium">Püsireeglid Argole</summary>
        <p className="mt-2 text-[12.5px] text-[var(--text-3)]">Argo järgib neid iga uue mustandi juures.</p>
        <textarea
          className={`${FIELD} mt-3`} rows={6} maxLength={4000} value={text} aria-label="Püsireeglid"
          placeholder="Näiteks: ära kunagi luba tarneaega." onChange={(e) => { setText(e.target.value); setNote(""); }}
        />
        <div className="mt-3 flex flex-wrap items-center gap-3">
          <Button onClick={save} disabled={busy}>Salvesta reeglid</Button>
          <span role="status" className="text-[12.5px] text-[var(--text-2)]">{note}</span>
        </div>
      </details>
    </Panel>
  );
}

export function Postkast() {
  const [items, setItems] = useState<Item[] | null>(null);
  const [rules, setRules] = useState("");
  const [error, setError] = useState("");
  const [dirty] = useState(() => new Set<string>());

  const load = useCallback(async () => {
    const { ok, data } = await argo("/api/postkast");
    if (ok && data.items) {
      setItems(data.items);
      setRules(data.rules ?? "");
      setError("");
    } else setError(data.error || "Laadimine ei õnnestunud.");
  }, []);
  useEffect(() => {
    const t = setTimeout(load, 0);
    return () => clearTimeout(t);
  }, [load]);
  useEffect(() => {
    const warn = (e: BeforeUnloadEvent) => { if (dirty.size) e.preventDefault(); };
    window.addEventListener("beforeunload", warn);
    return () => window.removeEventListener("beforeunload", warn);
  }, [dirty]);

  const onDirty = useCallback((key: string, on: boolean) => { if (on) dirty.add(key); else dirty.delete(key); }, [dirty]);
  const onDone = (key: string, done: boolean) => setItems((all) => all && all.map((i) => (i.key === key ? { ...i, done } : i)));
  const open = items?.filter((i) => !i.done) ?? [];
  const finished = items?.filter((i) => i.done) ?? [];

  return (
    <div className="mx-auto max-w-3xl">
      <header className="hq-rise pt-4 pb-8">
        <Eyebrow>Argo mustandid · viimased 14 päeva</Eyebrow>
        <h1 className="mt-2 text-[32px] font-semibold tracking-[-0.025em] md:text-[40px]">Postkast</h1>
        <p className="mt-2 text-[13.5px] text-[var(--text-3)]">
          Paranda mustandit, siis saada see siit või salvesta meiliprogrammi kausta Mustandid.
        </p>
      </header>
      {error && (
        <Panel className="mb-5 p-5">
          <p role="alert" className="text-[14px]">{error}</p>
          <Button className="mt-3" onClick={load}>Proovi uuesti</Button>
        </Panel>
      )}
      {!items && !error && <div className="space-y-5"><Skeleton className="h-16" /><Skeleton className="h-72" /></div>}
      {items && (
        <div className="space-y-5">
          <Rules initial={rules} />
          {open.length === 0 && <EmptyState icon={<Inbox className="h-6 w-6" />} title="Ootel mustandeid pole." />}
          {open.map((i) => <Draft key={i.key} item={i} onDone={onDone} onDirty={onDirty} />)}
          {finished.length > 0 && (
            <details>
              <summary className="cursor-pointer text-[14px] text-[var(--text-2)]">Tehtud ({finished.length})</summary>
              <div className="mt-4 space-y-5">
                {finished.map((i) => <Draft key={i.key} item={i} onDone={onDone} onDirty={onDirty} />)}
              </div>
            </details>
          )}
        </div>
      )}
    </div>
  );
}
