import { z } from "zod";

// zod probes eval support with new Function, which the page CSP blocks and reports.
z.config({ jitless: true });
