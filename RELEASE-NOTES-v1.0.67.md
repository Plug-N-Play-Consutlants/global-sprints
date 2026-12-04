# v1.0.67 — Azure storage initialization corrective candidate

Live v1.0.66 failed with TF1590005 on a content-addressed partition lookup. Treat explicit Azure document-not-found errors as expected only for optional lookups, including non-404 SDK envelopes; authorization errors take precedence. Bounded read-only retries follow confirmed or conflicting creates; no mutation replay. Active missing partitions remain fatal. Schema, partition IDs, cutover guard and journal are unchanged. Existing staged partitions can be reused. The actual host error envelope and production migration remain unverified.

Local baseline is byte-for-byte equivalent to all nine assets in the delivered v1.0.66 VSIX before edits. The source tree is reconstructed from the prior release; historical repository-only tests were not imported. No GitHub changes. See RELEASE-TEST-OUTPUT-v1.0.67.txt.
