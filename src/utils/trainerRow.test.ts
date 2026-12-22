import { describe, expect, it } from "vitest";
import { classesByTrainer, trainerRowToUI, type TrainerRow } from "./trainerRow";

const row: TrainerRow = { id: "t1", first_name: "Rana", last_name: "Coach", email: "rana@gym.dev", phone: null, specialties: ["Yoga"], rating: "4.8", status: "on_leave" };

describe("trainerRowToUI", () => {
  it("shows the gym's own class counts, not the demo's", () => {
    const counts = classesByTrainer([{ trainer_id: "t1" }, { trainer_id: "t2" }, { trainer_id: "t1" }, { trainer_id: null }]);
    expect(trainerRowToUI(row, counts)).toMatchObject({ name: "Rana Coach", specialty: "Yoga", rating: 4.8, status: "busy", phone: "", classes: 2 });
    expect(trainerRowToUI({ ...row, id: "t3" }, counts).classes).toBe(0);
  });
});
