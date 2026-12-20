-- Перенос существующих таблиц из public без копирования и удаления данных.
-- Один DO-блок выполняется атомарно, в том числе в DBeaver с Auto-commit.
DO $migration$
DECLARE
  item record;
BEGIN
  -- Тот же ключ блокировки используется при автоматической настройке сервера.
  PERFORM pg_advisory_xact_lock(318402);
  CREATE SCHEMA IF NOT EXISTS accounts;
  CREATE SCHEMA IF NOT EXISTS catalog;
  CREATE SCHEMA IF NOT EXISTS sales;
  CREATE SCHEMA IF NOT EXISTS content;

  FOR item IN
    SELECT * FROM (VALUES
      ('accounts', 'users'),
      ('accounts', 'user_sessions'),
      ('accounts', 'user_actions'),
      ('accounts', 'subscriptions'),
      ('catalog', 'categories'),
      ('catalog', 'manufacturers'),
      ('catalog', 'products'),
      ('catalog', 'product_images'),
      ('catalog', 'product_properties'),
      ('sales', 'cart_items'),
      ('sales', 'orders'),
      ('sales', 'order_items'),
      ('content', 'recipes'),
      ('content', 'feedback')
    ) AS targets(schema_name, table_name)
  LOOP
    IF to_regclass(format('%I.%I', 'public', item.table_name)) IS NOT NULL THEN
      -- Если существуют две копии таблицы, нельзя автоматически выбрать одну.
      IF to_regclass(format('%I.%I', item.schema_name, item.table_name)) IS NOT NULL THEN
        RAISE EXCEPTION 'Обнаружены обе таблицы: public.% и %.%. Проверьте данные перед переносом.',
          item.table_name, item.schema_name, item.table_name;
      END IF;
      EXECUTE format('ALTER TABLE %I.%I SET SCHEMA %I',
        'public', item.table_name, item.schema_name);
    END IF;
  END LOOP;
END;
$migration$;
