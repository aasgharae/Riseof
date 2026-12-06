-- Configure the agreed shield shop prices without rewriting an already-applied migration.
UPDATE seasonal_shield_products
SET gold_cost = CASE code
  WHEN 'shield_12h' THEN 1000
  WHEN 'shield_24h' THEN 1800
  ELSE gold_cost
END,
updated_at = now()
WHERE code IN ('shield_12h', 'shield_24h');
