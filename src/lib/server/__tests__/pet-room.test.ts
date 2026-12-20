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
  it("accepts each room id", () => {
    expect(parseMovePetInput({ room: "living" })).toEqual({ room: "living" });
    expect(parseMovePetInput({ room: "loft" })).toEqual({ room: "loft" });
    expect(parseMovePetInput({ room: "garden", extra: 1 })).toEqual({ room: "garden" });
  });

  it("rejects unknown, missing, and non-string rooms with 400", () => {
    expect400(() => parseMovePetInput({ room: "attic" }));
    expect400(() => parseMovePetInput({ room: "Living" }));
    expect400(() => parseMovePetInput({}));
    expect400(() => parseMovePetInput({ room: 2 }));
    expect(() => parseMovePetInput(null)).toThrow(ApiError);
    expect(() => parseMovePetInput(["loft"])).toThrow(ApiError);
  });
});

describe("pet room rules", () => {
  it("keeps the egg in 1F Living and reads a hatched duck's stored room", () => {
    expect(currentPetRoom({ petStage: "egg", petRoom: "garden" })).toBe("living");
    expect(currentPetRoom({ petStage: "duckling", petRoom: "loft" })).toBe("loft");
    expect(currentPetRoom({ petStage: "adult", petRoom: "garden" })).toBe("garden");
    expect(currentPetRoom({ petStage: "teen", petRoom: "attic" as RoomId })).toBe("living");
  });

  it("brings a hatched duck down to 1F Living for feeding activities only", () => {
    for (const type of ["checkin", "photo", "prompt", "moment"] as const) {
      expect(petRoomAfterActivity({ petStage: "young", petRoom: "garden" }, type)).toBe("living");
      expect(petRoomAfterActivity({ petStage: "young", petRoom: "loft" }, type)).toBe("living");
    }
    expect(petRoomAfterActivity({ petStage: "young", petRoom: "garden" }, "pet")).toBeNull();
    expect(petRoomAfterActivity({ petStage: "young", petRoom: "living" }, "checkin")).toBeNull();
    expect(petRoomAfterActivity({ petStage: "egg", petRoom: "loft" }, "checkin")).toBeNull();
  });

  it("has a friendly egg message", () => {
    expect(EGG_STAYS_IN_LIVING_MESSAGE).toBe("The egg stays cozy in 1F Living until it hatches!");
  });
});
