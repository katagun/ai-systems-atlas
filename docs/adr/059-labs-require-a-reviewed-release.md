# ADR 059: Labs require a reviewed release

**Accepted 2027-01-01** at the owner's direction. Supersedes the announcement exception in [ADR 044](044-a-lab-may-be-recorded-on-its-own-published-statement-of-frontier-intent.md) and extends the admission rules in ADRs 041, 048 and 053.

## Decision

Every published lab must have shipped at least one qualifying release. Review the release under its collection rules and verify the organization's role from primary evidence. Plans, funding, partnerships, papers and discovery listings alone cannot qualify a lab.

Use the first applicable link in the [Labs guide](../LABS.md#inclusion-gate). A reviewed model takes precedence over a system, then a robot, then an inference service. A service is a product in its own right. Its operator receives credit for the service alone unless separate evidence establishes authorship of a hosted model. Other organization links remain useful for discovery.

## Consequences

Validation rejects an unsupported basis or the loss of the last qualifying link. If a release leaves the catalog, recheck the remaining links, change the basis when warranted or hold the lab until a qualifying release can be reviewed. A gap in recent activity alone leaves the earlier release intact.

The lab stays unscored. The dialog shows the qualifying work even when the organization has no reviewed models. Model release counts and distribution filters continue to use only model records.
