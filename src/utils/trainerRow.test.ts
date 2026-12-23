import { describe, expect, it } from "vitest";
import { classesByTrainer, dbTrainerStatus, trainerRowToUI, type TrainerRow } from "./trainerRow";

const row: TrainerRow = { id: "t1", first_name: "Rana", last_name: "Coach", email: "rana@gym.dev", phone: null, specialties: ["Yoga"], rating: "4.8", status: "on_leave" };
const none = new Map<string, number>();

describe("trainerRowToUI", () => {
  it("shows the gym's own class counts, not the demo's", () => {
    const counts = classesByTrainer([{ trainer_id: "t1" }, { trainer_id: "t2" }, { trainer_id: "t1" }, { trainer_id: null }]);
    expect(trainerRowToUI(row, counts)).toMatchObject({ name: "Rana Coach", avatar: "RC", specialty: "Yoga", rating: 4.8, status: "on_leave", phone: "", classes: 2 });
    expect(trainerRowToUI({ ...row, id: "t3" }, counts).classes).toBe(0);
  });

  it("never makes up a rating, an experience or a specialty", () => {
    expect(trainerRowToUI({ ...row, rating: null, specialties: [] }, none)).toMatchObject({ rating: null, experience: "", specialty: "" });
    expect(trainerRowToUI({ ...row, metadata: { experience_level: "advanced" } }, none).experience).toBe("advanced");
  });

  it("keeps available and busy, which the table has no value for", () => {
    for (const status of ["active", "available", "busy", "on_leave", "inactive"] as const) {
      expect(trainerRowToUI({ ...row, status: dbTrainerStatus(status), metadata: { status_label: status } }, none).status).toBe(status);
    }
  });
});
