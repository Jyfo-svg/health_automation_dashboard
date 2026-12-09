import { clearDemo, db, putSetting, transaction, upsert } from "./db";
import { day } from "../src/types/health";
export function seedDemo(first = false) {
  transaction(() => {
    if (
      first &&
      db.prepare("SELECT 1 FROM settings WHERE key='initialized'").get()
    )
      return;
    clearDemo();
    const n = Math.round;
    for (let i = 0; i < 60; i++) {
      const date = day(i - 59),
        recovery = Math.sin(i * 1.7) * 0.55 + Math.cos(i * 0.24) * 0.45,
        load = (Math.sin(i * 0.85) + 1) / 2;
      const total = n(430 + 50 * recovery),
        deep = n(total * (0.22 + 0.025 * recovery)),
        rem = n(total * 0.21),
        rest = n(60 - 5 * recovery),
        steps = n(4200 + 6500 * load + 900 * recovery),
        active = n(steps * 0.047),
        intake = n(1840 + load * 370);
      upsert(
        "daily_sleep",
        date,
        {
          score: n(83 + 9 * recovery),
          total_minutes: total,
          deep_minutes: deep,
          rem_minutes: rem,
          light_minutes: total - deep - rem,
          awake_minutes: 14,
          bed_time: "23:15",
          wake_time: new Date(Date.UTC(2000, 0, 1, 23, 15 + total + 14))
            .toISOString()
            .slice(11, 16),
        },
        "demo",
      );
      upsert(
        "daily_activity",
        date,
        {
          steps,
          active_kcal: active,
          total_kcal: 1610 + active,
          distance_km: +(steps * 0.00072).toFixed(2),
          active_minutes: n(active / 8),
          standing_hours: 9 + n(load * 4),
        },
        "demo",
      );
      upsert(
        "daily_heart_rate",
        date,
        {
          resting_bpm: rest,
          min_bpm: rest - 6,
          max_bpm: n(120 + 40 * load),
          avg_bpm: n(rest + 15 + 9 * load),
          fat_burn_minutes: n(25 * load),
          cardio_minutes: n(15 * load),
        },
        "demo",
      );
      upsert(
        "daily_diet",
        date,
        {
          intake_kcal: intake,
          target_kcal: 2100,
          carbs_g: n((intake * 0.49) / 4),
          protein_g: n((intake * 0.21) / 4),
          fat_g: n((intake * 0.3) / 9),
          breakfast_kcal: n(intake * 0.22),
          lunch_kcal: n(intake * 0.37),
          dinner_kcal: n(intake * 0.34),
          snack_kcal:
            intake - n(intake * 0.22) - n(intake * 0.37) - n(intake * 0.34),
          water_ml: 1800 + n(load * 5) * 100,
        },
        "demo",
      );
      if (i % 4 !== 0)
        upsert(
          "workouts",
          date,
          {
            start_time: "18:30",
            type: ["户外跑步", "骑行", "健走"][i % 3],
            duration_minutes: n(22 + 30 * load),
            kcal: n(active * 0.65),
            distance_km: +(3 + 4 * load).toFixed(1),
            avg_bpm: n(105 + 25 * load),
            max_bpm: n(120 + 40 * load),
          },
          "demo",
        );
    }
    putSetting("initialized", true);
  });
}
