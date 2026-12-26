import { beforeEach, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({ findOneAndUpdate: vi.fn(), updateMany: vi.fn(), bulkWrite: vi.fn() }));
vi.mock("@/lib/db", () => ({ getDb: async () => ({ collection: () => mocks }) }));
import { checkAdmission } from "./coordination";

beforeEach(() => vi.clearAllMocks());

// A lease nobody releases blocks its provider account until it expires, 330 s later.
it("gives back every lease when taking one of them fails", async () => {
  mocks.updateMany.mockResolvedValue({});
  mocks.findOneAndUpdate.mockImplementation(async ({ _id }: { _id: string }) => {
    if (_id.includes("provider:")) throw new Error("socket timeout");
    return { _id, leases: [{ id: "lease-1", exp: Date.now() + 1000 }] };
  });
  await expect(checkAdmission(["global", "client:a", "provider:nvidia:account:1"], "lease-1")).rejects.toThrow("socket timeout");
  expect(mocks.updateMany).toHaveBeenCalledOnce();
  const [filter, update] = mocks.updateMany.mock.calls[0];
  expect(filter._id.$in).toHaveLength(3);
  expect(update).toEqual({ $pull: { leases: { id: "lease-1" } } });
});
