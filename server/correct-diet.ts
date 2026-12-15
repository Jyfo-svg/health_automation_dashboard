import type { DatabaseSync } from "node:sqlite";
import { confirmedDiet } from "../src/utils/nutrition";

// Explicit maintenance operation. No startup hook and no implicit database path.
// Confirmation supplied by the user on 2026-12-15, Phase 2.6A.1.
export function correctConfirmedDiet(db:DatabaseSync) {
  db.exec("BEGIN IMMEDIATE");
  try {
    const row=db.prepare("SELECT * FROM daily_diet WHERE date=?").get(confirmedDiet.date);
    const burn=db.prepare("SELECT total_kcal FROM daily_activity WHERE date=?").get(confirmedDiet.date);
    if(!row || row.source!=="adb" || row.breakfast_kcal!==151 || row.lunch_kcal!==748 || row.dinner_kcal!==1178 || burn?.total_kcal!==2515 ||
      !((row.snack_kcal===2515&&row.intake_kcal===2077)||(row.snack_kcal===520&&row.intake_kcal===2597)))
      throw Error("Correction preconditions differ. Review the source before applying.");
    db.prepare("UPDATE daily_diet SET snack_kcal=?,intake_kcal=? WHERE date=?").run(520,2597,confirmedDiet.date);
    db.exec("COMMIT");
  } catch(error) {db.exec("ROLLBACK");throw error;}
}
