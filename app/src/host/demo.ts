import shop from "../../../fixtures/examples/shop.plang?raw";
import { MemoryHost } from "./memoryHost";

/** Browser demo: a project folder with the shop example, kept in memory. */
export function demoHost(): MemoryHost {
  return new MemoryHost({ "/demo/shop.plang": shop }, "/demo");
}
