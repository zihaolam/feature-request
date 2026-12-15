/**
 * Type tests: `bun check` fails when the API's types stop reaching the dashboard. A value
 * that turned into `any` would pass every other check, so each `Not<IsAny<…>>` looks for it.
 */
import type { ElementInfo } from "@feature-request/worker/element";
import type { Status } from "@feature-request/worker/types";
import type { FeatureRequest, Inputs, Outputs, Project, Webhook } from "./trpc";

type IsAny<T> = 0 extends 1 & T ? true : false;
type Not<T extends boolean> = T extends true ? false : true;
type Equal<A, B> =
  (<T>() => T extends A ? 1 : 2) extends <T>() => T extends B ? 1 : 2
    ? true
    : false;
type Expect<T extends true> = T;

export type Tests = [
  Expect<Not<IsAny<Project>>>,
  Expect<Equal<Project["request_count"], number>>,
  Expect<Not<IsAny<FeatureRequest>>>,
  Expect<Equal<FeatureRequest["status"], Status>>,
  Expect<Equal<FeatureRequest["element"], ElementInfo | null>>,
  Expect<Equal<Outputs["requests"]["get"]["deliveries"][number]["ok"], number>>,
  Expect<Equal<Inputs["requests"]["setStatus"]["status"], Status>>,
  Expect<Equal<Webhook["enabled"], boolean>>,
  Expect<Equal<Outputs["me"]["email"], string>>,
  // A stored secret has no field to read.
  Expect<Equal<"secret" extends keyof Webhook ? true : false, false>>,
  Expect<
    Equal<
      "value" extends keyof Extract<
        Webhook["headers"][number],
        { secret: true }
      >
        ? true
        : false,
      false
    >
  >,
];
