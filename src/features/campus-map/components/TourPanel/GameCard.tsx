"use client";

/**
 * One stop's game: guess the year, pick one, true or false, or find it on the
 * map. The answer and its fun fact show once it's played.
 */

import { SPOT_TRIES, type Game, type GameResult } from "@/features/campus-map/lib/tours";
import styles from "./TourPanel.module.css";

export interface GameCardProps {
  game: Game;
  result?: GameResult;
  onAnswer: (picked: number | boolean) => void;
}

function choices(game: Game): { value: number | boolean; label: string }[] {
  if (game.type === "year") return game.options.map((y) => ({ value: y, label: String(y) }));
  if (game.type === "pick") return game.options.map((o, i) => ({ value: i, label: o }));
  if (game.type === "truefalse")
    return [
      { value: true, label: "True" },
      { value: false, label: "False" },
    ];
  return [];
}

export function GameCard({ game, result, onAnswer }: GameCardProps) {
  const taps = result?.taps?.length ?? 0;
  const done = game.type === "spot" ? !!result?.correct || taps >= SPOT_TRIES : !!result;
  const right = game.type === "truefalse" || game.type === "year" || game.type === "pick" ? game.answer : null;

  return (
    <section className={styles.game} aria-label="Your turn">
      <h3 className={styles.gameLabel}>Your turn</h3>
      <p className={styles.gameQuestion}>
        {game.type === "truefalse" ? (
          <>
            True or false? <span className={styles.statement}>{game.statement}</span>
          </>
        ) : (
          game.question
        )}
      </p>

      {game.type === "spot" ? (
        !done && (
          <p className={styles.spotHint} aria-live="polite">
            Tap the map where you think it is.{" "}
            <span className={styles.tries}>
              {SPOT_TRIES - taps} {SPOT_TRIES - taps === 1 ? "try" : "tries"} left
            </span>
          </p>
        )
      ) : (
        <div className={`${styles.options} ${styles[`options_${game.type}`]}`}>
          {choices(game).map((c) => {
            const isRight = c.value === right;
            const isPicked = result?.picked === c.value;
            return (
              <button
                key={String(c.value)}
                type="button"
                className={`${styles.option} ${
                  done && isRight ? styles.optionRight : done && isPicked ? styles.optionWrong : ""
                }`}
                disabled={done}
                aria-pressed={isPicked}
                onClick={() => onAnswer(c.value)}
              >
                {c.label}
              </button>
            );
          })}
        </div>
      )}

      {done && (
        <div
          className={`${styles.verdict} ${result?.correct ? styles.verdictRight : styles.verdictWrong}`}
          aria-live="polite"
        >
          <p className={styles.verdictWord}>
            {result?.correct
              ? game.type === "spot" && taps > 1
                ? `Found it, on try ${taps}.`
                : "Right!"
              : game.type === "spot"
                ? "It's here, ringed on the map."
                : "Not quite."}
          </p>
          <p className={styles.explain}>{game.explain}</p>
        </div>
      )}
    </section>
  );
}

export default GameCard;
