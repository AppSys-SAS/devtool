CREATE TABLE IF NOT EXISTS public.customers (
  id serial PRIMARY KEY,
  name text NOT NULL,
  email text NOT NULL UNIQUE
);
CREATE TABLE IF NOT EXISTS public.orders (
  id serial PRIMARY KEY,
  customer_id integer NOT NULL REFERENCES public.customers (id),
  total numeric(10, 2) NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now()
);
INSERT INTO public.customers (name, email) VALUES
  ('Ada Lovelace', 'ada@example.dev'),
  ('Alan Turing', 'alan@example.dev'),
  ('Grace Hopper', 'grace@example.dev')
ON CONFLICT DO NOTHING;
INSERT INTO public.orders (customer_id, total)
SELECT customers.id, (random() * 200)::numeric(10, 2) FROM public.customers, generate_series(1, 20)
WHERE NOT EXISTS (SELECT 1 FROM public.orders);
