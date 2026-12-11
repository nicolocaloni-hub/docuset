-- Un modulo inviato si chiude: dal link non si può più sovrascrivere la risposta né caricare file.
-- La produzione lo riapre azzerando form_links.submitted_at (pulsante "Riapri il modulo").
-- Stesse firme di prima: nessun drop, il modulo continua a funzionare durante l'aggiornamento.

-- Usata dalla policy di upload. Massimo 40 file per link: chi ha il link non può riempire lo storage.
create or replace function public.form_token_open(p_token text)
returns boolean language sql stable security definer set search_path = '' as $$
  select exists (
      select 1 from public.form_links
      where token = p_token and expires_at > now() and submitted_at is null)
    and (select count(*) from storage.objects
         where bucket_id = 'submissions' and (storage.foldername(name))[1] = p_token) < 40;
$$;

create or replace function public.submit_form(p_token text, p_data jsonb)
returns timestamptz language plpgsql security definer set search_path = '' as $$
declare
  link public.form_links;
begin
  select * into link from public.form_links
  where token = p_token and expires_at > now()
  for update;
  if not found then
    raise exception 'invalid_token' using errcode = 'P0001';
  end if;
  if link.submitted_at is not null then
    raise exception 'already_submitted' using errcode = 'P0001';
  end if;
  -- "is distinct from" e coalesce: un p_data nullo deve essere rifiutato, non saltare il controllo.
  if jsonb_typeof(p_data) is distinct from 'object' or coalesce(pg_column_size(p_data), 0) > 100000 then
    raise exception 'invalid_data' using errcode = 'P0001';
  end if;

  -- Una risposta per link: dopo una riapertura il nuovo invio sostituisce il precedente.
  insert into public.form_submissions (token, owner_id, production_id, person_id, data)
  values (p_token, link.owner_id, link.production_id, link.person_id, p_data)
  on conflict (token) do update set data = excluded.data, submitted_at = now();

  update public.form_links set submitted_at = now() where token = p_token;
  return now();
end $$;

revoke all on function public.form_token_open(text) from public;
revoke all on function public.submit_form(text, jsonb) from public;
grant execute on function public.form_token_open(text) to anon, authenticated;
grant execute on function public.submit_form(text, jsonb) to anon, authenticated;
