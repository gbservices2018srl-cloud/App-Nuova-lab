-- File (foto o PDF) nella chat: si aprono una volta sola, poi il file viene cancellato dall'archivio.
-- Già applicato sul database. Solo colonne nuove: i messaggi esistenti non cambiano.
alter table public.messaggi add column if not exists file_path text;
alter table public.messaggi add column if not exists file_nome text;
alter table public.messaggi add column if not exists file_tipo text;
alter table public.messaggi add column if not exists file_dim integer;
alter table public.messaggi add column if not exists file_aperto_il timestamptz;
alter table public.messaggi add column if not exists file_aperto_da uuid;
-- archivio privato: nessuna regola di accesso, lo usa solo la funzione «file-chat» (chiave di servizio)
insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('chat-file', 'chat-file', false, 15728640, array['image/jpeg','image/png','image/webp','image/heic','image/heif','application/pdf'])
on conflict (id) do nothing;
