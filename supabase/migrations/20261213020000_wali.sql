-- Wali (guardian) role. Nilai enum harus di-commit sebelum dipakai; objek yang
-- merujuk 'wali' ada di 20261213020100_wali_followup.sql.
alter type public.inventory_role add value if not exists 'wali';
