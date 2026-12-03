# Private workspace authority

Proposed pilot contract for [issue 53](https://github.com/castlemilk/token-horizon/issues/53). The existing Worker serves public crew features and version 1 shared reports. Private workspace endpoints and storage require a separate implementation. This contract defines how to verify that implementation before admitting private usage.

## Identity and grants

| Record | Authority and permitted use |
| --- | --- |
| Person | Internal ID mapped to a verified sign-in subject. Display handles and matching emails do not establish ownership. |
| Published profile | A person's opt-in public aggregate. A person may belong to a workspace without publishing. |
| Public crew | Community membership for public aggregation and existing share scopes. The crew ID, roster and owner confer no workspace permissions. |
| Private workspace | Immutable tenant ID. Its authority stores membership, grants, report audiences, policy revision and retention policy. One person can hold different grants in different workspaces. |
| Source | A device or service principal explicitly bound to a workspace, a contribution policy and a source credential. Rotation revokes the old credential. Ingest permission confers no read access. |

Authorize each request against the resource's stored workspace ID. Require an active principal, the exact operation and an applicable grant at the current revision. Define distinct grants for aggregate read, named read, ingest, export and administration. Export requires export permission plus current read permission for every dimension requested. An administrator can manage a workspace without reading named usage. Public claim tokens and client-supplied handles have no role in this decision.

## Reports, exports and revocation

1. When creating a private report the publisher selects exactly one workspace and one audience from that workspace. Require permission for every included field. Store the immutable workspace ID, report ID, audience ID, audience revision, permitted dimensions and publisher. Reject missing or mixed tenant references before creating the report.
2. Resolve the report by ID and check its stored workspace and audience on every read. Require current membership, read grants and inclusion in the bound audience. No other common workspace or crew, including one with an identical display name, satisfies these conditions. A publisher must also pass the current workspace check.
3. Use a strongly consistent, serialized workspace authority for membership, grants and audience changes. Increment the relevant revision in the same transaction. A changed audience invalidates the old share until an authorized publisher explicitly rebinds it. A new member's ordinary grant cannot expand the audience of a previously issued report. If current authority is unavailable, return no private data.
4. Recheck permissions at export submission, execution and download. Bind the job and its artifact to workspace, dimensions, requester and revisions. Revocation while queued or after artifact creation prevents delivery. Authorize each download through the workspace service. Do not issue a reusable direct object URL. Delivered copies are outside service recall.
5. Serialize owner removals and demotions, including account deletion, against the current owner set. A transaction that would remove the last active owner fails. A conflicting update retries against the committed revision. An audit event records the principal, action, revision and outcome without usage contents or credentials.

## Contribution and retention

Joining creates only a membership. Each source requires explicit consent for a workspace, a start time and the dimensions shared. The pilot accepts future contributions from that point. For a source contributing to multiple workspaces, record each allocation independently and enforce each tenant's policy on its own copy. Revoking consent stops future ingest. Require the workspace to set its retention window before ingest and disclose what happens to existing contributions on removal or deletion. Expiry and authorized deletion cover raw records, derived aggregates and stored exports. Publish no workspace usage to a profile or public crew as a side effect.

## Legacy links

Keep the existing `scope: org` route and “My teams” audience. It uses the current intersection of publisher and recipient public crew memberships. Joining or leaving can change access. A workspace report uses a new version and resource type. Its resolver never falls through to the public or legacy resolver. To migrate, preview the chosen audience, require the publisher's confirmation and issue a new private report ID. Retiring the legacy link is a separate explicit action.

## Acceptance evidence for the private pilot

Use synthetic people, two workspaces A and B, a common public crew and isolated storage. Run each case through the candidate Worker routes and production-equivalent consistency mechanism. Keep only status codes, counts and revisions in evidence.

| Case | Expected observation |
| --- | --- |
| Report bound to A, reader shares only B and the public crew | Read denied. Adding an explicit A membership, read grant and audience inclusion enables the newly bound report. |
| Admin with aggregate read requests named data or exports it | Both denied. An export grant by itself still cannot release named data. |
| Source A submits data under B or tries to read a report | Both denied. A valid, consented ingest into A records one contribution. |
| Tenant or report ID substituted, including previews and downloads | No private fields or bytes returned. An anonymous request for a known and an unknown private ID discloses the same information. |
| Membership or grant revoked after a successful read | Repeat the identical request with a warm cache and a second service instance. Both deny it after the revision commits. |
| Audience broadens after issuance | Old report stays inaccessible at the changed revision. The publisher can mint an explicitly bound replacement after preview. |
| Two owners simultaneously demote each other | Exactly one demotion commits and at least one active owner remains. Retry the losing request with the current revision. |
| Export revoked while queued and again after materialization | The queued job produces no deliverable. A completed artifact returns no bytes after revocation. A consistently authorized control can download. |
| Person joins A, joins B, opts in only to A, then revokes | Both workspaces start empty. Only A gets the subsequent eligible event. Neither receives further events after revocation. Expiry and deletion are verified against stored derivatives. |
| Legacy publisher and reader share two crews, then leave different crews | Original link works while one common crew remains and denies after the last overlap ends. The Worker regression exercises this existing behavior. |

The private cases are release gates. A checklist or an in-memory policy test alone cannot establish cross-instance revocation or transaction isolation. The existing public crew implementation and private pilot implementation should retain separate test evidence.

## First implementation — aggregate report links

The Worker exposes a publisher page at `/private-workspaces/{workspaceId}/reports`. An authorized publisher chooses an existing aggregate and an audience. The resulting page can be shared using its URL. A recipient signs in with a Token Horizon browser session and must still hold the effective read grant. Publishers can revoke a link from the same page.

This implementation targets **provisioned workspaces**. An operator can bind a dedicated private R2 bucket as `PRIVATE_WORKSPACES` in an isolated environment. The production configuration omits that binding. Private requests then return 404. The public leaderboard and legacy shares use their existing storage.

### Storage and publisher contract

One uncached `workspaces/{workspaceId}.json` document holds a workspace's version 1 authority, approved aggregate periods and report bindings. Workspace, audience and snapshot identifiers are UUIDv4 values. The synthetic example in [the Worker fixture](../../cloudflare/fixtures/workspace-reports.mjs) shows the complete shape. Only a trusted authority writer may provision or revise this document.

- Grants are keyed by verified provider and subject. Allocate monotonically increasing positive revisions, including across removal and rejoin. Grant aggregate read and report publishing separately. Membership and administration alone grant neither.
- Each audience contains its label, revision, and an explicit map from principal to grant revision. Advance the audience revision on every membership change. Never reuse retired revisions or IDs. The publisher must also belong to the chosen audience.
- An approved snapshot contains aggregate input and output counts, an exclusive ending hour, a starting hour (both epoch seconds aligned to UTC hours), and an absolute expiry in milliseconds. Source consent, origin and the retention decision belong to its trusted producer. Freeze snapshots or advance the revision on correction. Never seed them from personal history on join. The reporting API accepts no usage payloads, named dimensions or public crew data.
- Authority writers must use conditional writes against the current R2 ETag, repeat their permission checks after conflicts and preserve concurrent report records. Readers load one authoritative object per request. Revoking the publisher, revising the audience or correcting/removing the snapshot invalidates the issued link. An unavailable authority returns no report.
- The report expires at the earlier of seven days or the snapshot's expiry. A workspace supports at most 128 unexpired links and revocation tombstones within a 256 KiB authority document. Expired links are inaccessible immediately and removed at the next create. The upstream retention job remains responsible for physical deletion of expired snapshots and documents.

The JSON endpoints use the same browser session and require a matching `Origin` on mutations.

| Operation | Request |
| --- | --- |
| List eligible audiences, snapshots and the publisher's active links | `GET /api/private-workspaces/{workspaceId}/reports` |
| Create a link | `POST` the collection with JSON fields `requestId`, `audienceId`, `audienceRevision`, `snapshotId` and `snapshotRevision`. Generate a new UUIDv4 request ID per intended link. Identical retries return the active original link. Reusing its request ID after revocation returns a conflict while the tombstone is retained. |
| Open or revoke a link | `GET` or `DELETE /api/private-workspaces/{workspaceId}/reports/{reportId}`. Only the current authorized publisher can revoke it through this endpoint. |

A signed-in member can leave using `DELETE /api/private-workspaces/{workspaceId}/membership` with a matching origin. This advances their grant revision, removes their permissions and keeps a tombstone for future regrant. An active owner is identified by `owner: true`. Two concurrent departures cannot remove the last owner. Existing contributions remain subject to workspace retention.

The pilot still requires provisioning, invitations and role administration, source consent and ingest, retention enforcement and export authorization. The Worker tests exercise the report pages, access changes, retries and legacy routes. The runtime test uses two Worker instances against the same local R2 implementation for concurrent publication and revocation.
