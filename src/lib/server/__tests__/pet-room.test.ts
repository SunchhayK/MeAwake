import { describe, expect, it } from "vitest";
import type { RoomId } from "@/lib/room-slots";
import { ApiError } from "../errors";
import { EGG_STAYS_IN_LIVING_MESSAGE, currentPetRoom, petRoomAfterActivity } from "../room-state";
import { parseMovePetInput } from "../validation";

function expect400(fn: () => unknown) {
  try {
    fn();
  } catch (error) {
    expect(error).toBeInstanceOf(ApiError);
    expect((error as ApiError).status).toBe(400);
    expect((error as ApiError).message).toMatch(/room must be/);
    return;
  }
  throw new Error("expected a 400 ApiError");
}

describe("parseMovePetInput", () => {
  it("accepts all 6 room ids and an optional petId", () => {
    const petId = "7f2b1c8e-1111-4a4a-9c9c-000000000001";
    for (const room of ["living", "loft", "garden", "courtyard", "kitchen", "observatory"] as const) {
      expect(parseMovePetInput({ room })).toEqual({ room });
    }
    expect(parseMovePetInput({ petId, room: "observatory" })).toEqual({ petId, room: "observatory" });
  });

  it("rejects unknown, missing, and non-string rooms with 400", () => {
    expect400(() => parseMovePetInput({ room: "attic" }));
    expect400(() => parseMovePetInput({ room: "Living" }));
    expect400(() => parseMovePetInput({}));
    expect400(() => parseMovePetInput({ room: 2 }));
    expect(() => parseMovePetInput({ room: "loft", petId: "not-a-uuid" })).toThrow(ApiError);
    expect(() => parseMovePetInput(null)).toThrow(ApiError);
    expect(() => parseMovePetInput(["loft"])).toThrow(ApiError);
  });
});

describe("pet room rules", () => {
  it("keeps the egg in 1F Living and reads a hatched pet's stored room across all 6 rooms", () => {
    expect(currentPetRoom({ stage: "egg", room: "garden" })).toBe("living");
    expect(currentPetRoom({ stage: "duckling", room: "loft" })).toBe("loft");
    expect(currentPetRoom({ stage: "adult", room: "observatory" })).toBe("observatory");
    expect(currentPetRoom({ stage: "grown", room: "courtyard" })).toBe("courtyard");
    expect(currentPetRoom({ stage: "teen", room: "attic" as RoomId })).toBe("living");
  });

  it("brings a hatched duck down to 1F Living for feeding activities only", () => {
    for (const type of ["checkin", "photo", "prompt", "moment"] as const) {
      expect(petRoomAfterActivity({ stage: "young", room: "garden" }, type)).toBe("living");
      expect(petRoomAfterActivity({ stage: "young", room: "kitchen" }, type)).toBe("living");
      expect(petRoomAfterActivity({ stage: "young", room: "observatory" }, type)).toBe("living");
    }
    expect(petRoomAfterActivity({ stage: "young", room: "garden" }, "pet")).toBeNull();
    expect(petRoomAfterActivity({ stage: "young", room: "living" }, "checkin")).toBeNull();
    expect(petRoomAfterActivity({ stage: "egg", room: "loft" }, "checkin")).toBeNull();
  });

  it("has a friendly egg message", () => {
    expect(EGG_STAYS_IN_LIVING_MESSAGE).toBe("The egg stays cozy in 1F Living until it hatches!");
  });
});
