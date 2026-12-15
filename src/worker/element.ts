/** What the widget sends about the page. The widget, the Worker and the dashboard share it. */
import { z } from "zod";

export const elementSchema = z.object({
  selector: z.string(),
  tag: z.string(),
  id: z.string().optional(),
  classes: z.array(z.string()).optional(),
  text: z.string().optional(),
  html: z.string(),
  attributes: z.record(z.string(), z.string()),
  rect: z.object({
    x: z.number(),
    y: z.number(),
    width: z.number(),
    height: z.number(),
  }),
  componentStack: z.array(
    z.object({ name: z.string(), source: z.string().optional() }),
  ),
});
export type ElementInfo = z.infer<typeof elementSchema>;
export type ComponentFrame = ElementInfo["componentStack"][number];

export const contextSchema = z.object({
  viewport: z
    .object({ width: z.number(), height: z.number(), dpr: z.number() })
    .optional(),
  scroll: z.object({ x: z.number(), y: z.number() }).optional(),
  userAgent: z.string().optional(),
  language: z.string().optional(),
  referrer: z.string().optional(),
});
export type RequestContext = z.infer<typeof contextSchema>;
