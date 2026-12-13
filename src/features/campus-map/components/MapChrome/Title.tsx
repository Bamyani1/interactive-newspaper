/**
 * The title: plain lettering on the dark surface, so it doesn't read as part of the map.
 */

import styles from "./Title.module.css";

export function Title() {
  return (
    <div className={styles.title}>
      <h1 className={styles.name}>Ohio Wesleyan</h1>
      <p className={styles.sub}>Campus map, 1936</p>
    </div>
  );
}
