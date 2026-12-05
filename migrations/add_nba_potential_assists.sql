-- Per-game potential assists from BallDontLie tracking (type=passing → stats.potential_ast).
ALTER TABLE public.nba_player_game_advanced
  ADD COLUMN IF NOT EXISTS potential_assists SMALLINT;
