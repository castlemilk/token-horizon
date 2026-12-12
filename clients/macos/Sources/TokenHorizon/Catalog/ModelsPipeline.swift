import Foundation

enum ModelsPipeline {
    struct TopPickModel: Identifiable, Equatable {
        var id: String { row.id }
        let rank: Int
        let row: ModelRow
        let valueScore: Double
        let rawScore: Double
        let perfScore: Double
        let blendedCostPerM: Double
        let badge: String
        let badgeColor: String
        let reason: String

        static func == (lhs: TopPickModel, rhs: TopPickModel) -> Bool {
            lhs.rank == rhs.rank && lhs.id == rhs.id && lhs.valueScore == rhs.valueScore && lhs.badge == rhs.badge
        }
    }

    struct Result {
        let base: [ModelRow]
        let filtered: [ModelRow]
        let scopeCounts: [ModelFilterScope: Int]
        /// Faceted plan counts over `base` (same basis as `scopeCounts`): the
        /// dropdown badge for a plan shows how many rows selecting it yields.
        let planCounts: [String: Int]
        let uncoveredCount: Int
        let localCount: Int
        let topPicks: [TopPickModel]
        var baseKey: String
    }

    /// Main-thread state for the Models tab. Rows, facet counts and picks always
    /// come from one completed pipeline run, even when searches finish out of order.
    struct DashboardCache {
        private var requestedKey: String?
        private var generation: UInt64 = 0
        private(set) var result: Result?

        mutating func begin(key: String, force: Bool = false) -> UInt64? {
            guard force || requestedKey != key else { return nil }
            requestedKey = key
            generation += 1
            return generation
        }

        mutating func publish(_ result: Result, for request: UInt64) {
            guard request == generation else { return }
            self.result = result
        }

        func count(for scope: ModelFilterScope) -> Int {
            result?.scopeCounts[scope] ?? 0
        }
    }

    /// Preserve publish-order independence while associating usage with the model
    /// that produced it. Equal totals can describe different active models.
    static func usageContentFingerprint(usageModels: [ModelUsage], syntheticModels: [ModelUsage]) -> String {
        let usage = usageModels.reduce(0) { $0 &+ $1.hashValue }
        let synthetic = syntheticModels.reduce(0) { $0 &+ $1.hashValue }
        return "\(usage)#\(synthetic)"
    }

    /// Full recompute key for the MODELS tab. Built only from cheap scalar
    /// accessors so a key comparison never materializes the catalog (an O(n)
    /// dedupe over ~9k entries).
    static func baseKey(
        catalogCount: Int,
        revision: Int,
        usageModels: [ModelUsage],
        syntheticModels: [ModelUsage],
        search: String,
        scope: ModelFilterScope,
        planFilter: ModelPlanFilter = .all,
        sortColumn: ModelTableColumn,
        sortAscending: Bool
    ) -> String {
        let fingerprint = usageContentFingerprint(usageModels: usageModels, syntheticModels: syntheticModels)
        return "\(catalogCount)-\(revision)-\(usageModels.count)-\(syntheticModels.count)-\(fingerprint)-\(search)-\(scope.rawValue)-\(planFilter.rawValue)-\(sortColumn.rawValue)-\(sortAscending)"
    }

    static func compute(
        search: String,
        scope: ModelFilterScope,
        planFilter: ModelPlanFilter = .all,
        sortColumn: ModelTableColumn,
        sortAscending: Bool,
        catalog: [ModelCatalog.Entry],
        syntheticModels: [ModelUsage],
        usageModels: [ModelUsage]
    ) -> Result {
        let clock = ContinuousClock()
        let t0 = clock.now

        var rowMap: [String: ModelRow] = [:]
        var hostCounts: [String: Int] = [:]
        /// The rank of the route that currently represents each family: the
        /// lab's own route first, then a plan, then a reseller (see
        /// `ModelCatalog.pricingAuthority`).
        var entryRank: [String: (direct: Int, tier: Int)] = [:]
        /// The route that speaks for a family: its identity and its context
        /// window. The row carries THIS route's name, price and window, not
        /// those of whichever route happened to be merged last.
        struct FamilyRepresentative {
            let canon: (family: String, displayName: String, providerId: String, providerName: String)
            let contextK: Int
        }
        var familyRep: [String: FamilyRepresentative] = [:]
        // Memoize catalog lookups: the same model id can appear in many
        // synthetic/usage rows, and a miss costs an O(n) suffix scan in
        // ModelCatalog.lookup. One dict lookup per row instead.
        var lookupMemo: [String: ModelCatalog.Entry?] = [:]
        func memoizedLookup(id: String) -> ModelCatalog.Entry? {
            if let hit = lookupMemo[id] { return hit }
            let entry = ModelCatalog.shared.lookup(id: id)
            lookupMemo[id] = entry
            return entry
        }
        let totalExpected = catalog.count + syntheticModels.count + usageModels.count
        rowMap.reserveCapacity(totalExpected)
        hostCounts.reserveCapacity(totalExpected)

        // Raw source providers per canonical family. Plan coverage is declared
        // against these ids (`opencode-go`, `zai-coding-plan`, …), which the
        // canonical merge rewrites away — so they have to be gathered during
        // the same pass we already run over the catalog (zero extra cost).
        var familySources: [String: Set<String>] = [:]

        for cat in catalog {
            let canon = ModelCatalog.canonicalIdentity(provider: cat.provider, model: cat.id)
            let familyKey = canon.family
            let rawProvider = cat.provider.lowercased()
            if !rawProvider.isEmpty { familySources[familyKey, default: []].insert(rawProvider) }
            hostCounts[familyKey, default: 0] += 1
            let isPrimary = cat.provider.lowercased() == canon.providerId
            // Which route's pricing represents the model: the lab's own route
            // first, then a plan that passes the list price through, then a
            // reseller (whose price is its own). Without this the row took
            // whichever route the catalog happened to list first — a
            // regional or discounted route could speak for the model.
            let rank = (direct: isPrimary ? 0 : 1,
                        tier: ModelCatalog.pricingAuthority(provider: cat.provider))
            let existingRank = entryRank[familyKey] ?? (direct: 1, tier: Int.max)
            if let existing = rowMap[familyKey] {
                var mergedCat = existing.catalog ?? cat
                var rep = familyRep[familyKey]
                    ?? FamilyRepresentative(canon: canon, contextK: cat.contextK)
                if rank < existingRank {
                    // A more authoritative route: it represents the model now.
                    mergedCat = cat
                    // Missing prices can inherit a paid offer. A confirmed free tier cannot.
                    if mergedCat.publishedFree != true, mergedCat.inputPerM == 0, let old = existing.catalog, old.inputPerM > 0 {
                        mergedCat.inputPerM = old.inputPerM
                        mergedCat.outputPerM = old.outputPerM
                        mergedCat.cacheReadPerM = old.cacheReadPerM
                    }
                    rep = FamilyRepresentative(canon: canon, contextK: cat.contextK)
                    familyRep[familyKey] = rep
                    entryRank[familyKey] = rank
                } else if rank == existingRank {
                    if mergedCat.publishedFree != true {
                        if mergedCat.inputPerM == 0 && cat.inputPerM > 0 { mergedCat.inputPerM = cat.inputPerM }
                        if mergedCat.outputPerM == 0 && cat.outputPerM > 0 { mergedCat.outputPerM = cat.outputPerM }
                        if mergedCat.cacheReadPerM == nil { mergedCat.cacheReadPerM = cat.cacheReadPerM }
                    }
                    if mergedCat.contextK == 0 && cat.contextK > 0 { mergedCat.contextK = cat.contextK }
                    if mergedCat.benchmarks == nil && cat.benchmarks != nil { mergedCat.benchmarks = cat.benchmarks }
                    if mergedCat.reasoning == nil && cat.reasoning != nil { mergedCat.reasoning = cat.reasoning }
                    if mergedCat.vision == nil && cat.vision != nil { mergedCat.vision = cat.vision }
                    if mergedCat.openWeights == nil && cat.openWeights != nil { mergedCat.openWeights = cat.openWeights }
                    if mergedCat.discountPercent == nil && cat.discountPercent != nil { mergedCat.discountPercent = cat.discountPercent }
                    if mergedCat.discountLabel == nil && cat.discountLabel != nil { mergedCat.discountLabel = cat.discountLabel }
                    if mergedCat.discountDetail == nil && cat.discountDetail != nil { mergedCat.discountDetail = cat.discountDetail }
                    if mergedCat.originalInputPerM == nil && cat.originalInputPerM != nil { mergedCat.originalInputPerM = cat.originalInputPerM }
                    if mergedCat.originalOutputPerM == nil && cat.originalOutputPerM != nil { mergedCat.originalOutputPerM = cat.originalOutputPerM }
                } else {
                    // A less authoritative route. Do not let reseller pricing
                    // corrupt the model's own price — but do not leave the
                    // model priceless either: a route that does quote a price
                    // fills an empty one.
                    if mergedCat.publishedFree != true && mergedCat.inputPerM == 0 && cat.inputPerM > 0 {
                        mergedCat.inputPerM = cat.inputPerM
                        mergedCat.outputPerM = cat.outputPerM
                        mergedCat.cacheReadPerM = cat.cacheReadPerM
                    }
                    if mergedCat.benchmarks == nil && cat.benchmarks != nil { mergedCat.benchmarks = cat.benchmarks }
                    if mergedCat.docUrl == nil && cat.docUrl != nil { mergedCat.docUrl = cat.docUrl }
                    if mergedCat.description == nil && cat.description != nil { mergedCat.description = cat.description }
                }
                // The row carries the representative's identity: the route
                // that speaks for the model, not whichever route was merged
                // last (a Bedrock route must not label an OpenAI model).
                mergedCat.provider = rep.canon.providerId
                mergedCat.providerName = rep.canon.providerName
                mergedCat.name = rep.canon.displayName
                var u = existing.usage
                u.provider = rep.canon.providerId
                u.model = canon.family
                if rep.contextK > 0 {
                    u.contextK = rep.contextK
                } else if u.contextK == 0 && cat.contextK > 0 {
                    u.contextK = cat.contextK
                }
                rowMap[familyKey] = ModelRow(usage: u, catalog: mergedCat, hostCount: hostCounts[familyKey] ?? 1)
            } else {
                entryRank[familyKey] = rank
                familyRep[familyKey] = FamilyRepresentative(canon: canon, contextK: cat.contextK)
                var updatedCat = cat
                updatedCat.name = canon.displayName
                updatedCat.provider = canon.providerId
                updatedCat.providerName = canon.providerName
                let usage = ModelUsage(
                    provider: canon.providerId,
                    model: canon.family,
                    tokensAll: 0,
                    tokensToday: 0,
                    cost: 0,
                    messages: 0,
                    free: cat.inputPerM == 0 && cat.outputPerM == 0,
                    cacheReadAll: 0,
                    estCost: 0,
                    contextK: cat.contextK,
                    isLocal: canon.providerId == "ollama"
                )
                rowMap[familyKey] = ModelRow(usage: usage, catalog: updatedCat, hostCount: 1)
            }
        }

        for m in syntheticModels {
            let canon = ModelCatalog.canonicalIdentity(provider: m.provider, model: m.model)
            let familyKey = canon.family
            hostCounts[familyKey, default: 0] += 1
            let cat = memoizedLookup(id: m.model) ?? memoizedLookup(id: canon.family)
            if let existing = rowMap[familyKey] {
                var u = existing.usage
                u.isLocal = true
                if m.tokPerSec != nil { u.tokPerSec = m.tokPerSec }
                if m.promptTokPerSec != nil { u.promptTokPerSec = m.promptTokPerSec }
                if m.paramSize != nil { u.paramSize = m.paramSize }
                if m.quant != nil { u.quant = m.quant }
                if m.contextK > 0 { u.contextK = m.contextK }
                if !m.capabilities.isEmpty { u.capabilities = m.capabilities }
                if m.localModelName != nil { u.localModelName = m.localModelName }
                rowMap[familyKey] = ModelRow(usage: u, catalog: existing.catalog ?? cat, hostCount: hostCounts[familyKey] ?? 1)
            } else {
                var u = m
                u.model = canon.family
                u.isLocal = true
                var newCat = cat ?? ModelCatalog.Entry(
                    id: canon.family,
                    name: canon.displayName,
                    provider: canon.providerId,
                    providerName: canon.providerName,
                    inputPerM: 0,
                    outputPerM: 0,
                    contextK: m.contextK,
                    openWeights: true
                )
                newCat.name = canon.displayName
                newCat.providerName = canon.providerName
                rowMap[familyKey] = ModelRow(usage: u, catalog: newCat, hostCount: 1)
            }
        }

        for m in usageModels {
            let canon = ModelCatalog.canonicalIdentity(provider: m.provider, model: m.model)
            let familyKey = canon.family
            let cat = memoizedLookup(id: m.model) ?? memoizedLookup(id: canon.family)
            if let existing = rowMap[familyKey] {
                var u = existing.usage
                var catMerged = existing.catalog ?? cat
                u.provider = canon.providerId
                u.model = canon.family
                u.tokensAll += m.tokensAll
                u.tokensToday += m.tokensToday
                u.cost += m.cost
                u.messages += m.messages
                if m.tokPerSec != nil { u.tokPerSec = m.tokPerSec }
                if m.contextK > 0 { u.contextK = m.contextK }
                if m.localModelName != nil { u.localModelName = m.localModelName }
                if catMerged != nil && catMerged?.publishedFree != true {
                    if catMerged!.inputPerM == 0 && (cat?.inputPerM ?? 0) > 0 { catMerged!.inputPerM = cat!.inputPerM }
                    if catMerged!.outputPerM == 0 && (cat?.outputPerM ?? 0) > 0 { catMerged!.outputPerM = cat!.outputPerM }
                }
                if u.cost == 0, let c = catMerged, (c.inputPerM > 0 || c.outputPerM > 0) {
                    let blended = (c.inputPerM * 0.20 + c.outputPerM * 0.20 + (c.cacheReadPerM ?? (c.inputPerM * 0.10)) * 0.60) / 1_000_000.0
                    u.estCost = Double(u.tokensAll) * blended
                }
                rowMap[familyKey] = ModelRow(usage: u, catalog: catMerged, hostCount: hostCounts[familyKey] ?? 1)
            } else {
                var u = m
                u.provider = canon.providerId
                u.model = canon.family
                u.isLocal = canon.providerId == "ollama"
                if u.cost == 0, let c = cat, (c.inputPerM > 0 || c.outputPerM > 0) {
                    let blended = (c.inputPerM * 0.20 + c.outputPerM * 0.20 + (c.cacheReadPerM ?? (c.inputPerM * 0.10)) * 0.60) / 1_000_000.0
                    u.estCost = Double(u.tokensAll) * blended
                }
                var newCat = cat ?? ModelCatalog.Entry(
                    id: canon.family,
                    name: canon.displayName,
                    provider: canon.providerId,
                    providerName: canon.providerName,
                    inputPerM: cat?.inputPerM ?? 0,
                    outputPerM: cat?.outputPerM ?? 0,
                    contextK: m.contextK > 0 ? m.contextK : (cat?.contextK ?? 128)
                )
                newCat.name = canon.displayName
                newCat.provider = canon.providerId
                newCat.providerName = canon.providerName
                rowMap[familyKey] = ModelRow(usage: u, catalog: newCat, hostCount: 1)
            }
        }

        // Stamp plan coverage once here; rows then carry it through filtering,
        // sorting and the UI without re-walking the catalog per body update.
        let planDoc = ModelPlanIndex.plans()
        var planIdsByFamily: [String: [String]] = [:]
        if !planDoc.plans.isEmpty, !familySources.isEmpty {
            planIdsByFamily.reserveCapacity(familySources.count)
            for (family, sources) in familySources {
                let ids = ModelPlanIndex.planIds(familySources: sources, plans: planDoc.plans)
                if !ids.isEmpty { planIdsByFamily[family] = ids }
            }
        }

        var base: [ModelRow] = []
        base.reserveCapacity(rowMap.count)
        for (family, row) in rowMap {
            var stamped = row
            if !planIdsByFamily.isEmpty { stamped.planIds = planIdsByFamily[family] ?? [] }
            base.append(stamped)
        }

        // Single combined scope+search pass (was two filter passes with an
        // intermediate array). Scope predicate first (cheap bool checks),
        // search second (string matching).
        let q = search.lowercased().trimmingCharacters(in: .whitespaces)
        let hasQuery = !q.isEmpty
        func passesScope(_ row: ModelRow) -> Bool {
            switch scope {
            case .all: return true
            case .cloud: return !row.isLocal
            case .local: return row.isLocal
            case .freeOpen: return row.isFree || row.isLocal
            case .benchmarked: return row.sweScore != nil || row.lcbScore != nil
            case .active: return row.usage.tokensAll > 0 || row.usage.cost > 0
            }
        }
        func passesPlan(_ row: ModelRow) -> Bool {
            switch planFilter {
            case .all: return true
            case .uncovered: return row.planIds.isEmpty
            case .plan(let id): return row.planIds.contains(id)
            }
        }
        func passesSearch(_ row: ModelRow) -> Bool {
            guard hasQuery else { return true }
            // Lowercased-contains is cheaper than repeated ICU
            // localizedCaseInsensitiveContains and matches the already-lowered q.
            if row.displayName.lowercased().contains(q) { return true }
            if row.usage.model.lowercased().contains(q) { return true }
            if row.usage.provider.lowercased().contains(q) { return true }
            if row.providerDisplay.lowercased().contains(q) { return true }
            if let d = row.catalog?.description, d.lowercased().contains(q) { return true }
            if let p = row.usage.paramSize, p.lowercased().contains(q) { return true }
            if let qt = row.usage.quant, qt.lowercased().contains(q) { return true }
            if !row.planIds.isEmpty, planDoc.plans.contains(where: { plan in
                row.planIds.contains(plan.id) && (plan.name.lowercased().contains(q) || plan.short.lowercased().contains(q))
            }) { return true }
            return false
        }
        var list: [ModelRow] = []
        list.reserveCapacity(base.count)
        for row in base where passesScope(row) && passesSearch(row) {
            list.append(row)
        }
        if planFilter != .all { list = list.filter(passesPlan) }

        list.sort { a, b in
            let asc = sortAscending
            switch sortColumn {
            case .model:
                let cmp = a.displayName.caseInsensitiveCompare(b.displayName)
                if cmp != .orderedSame { return asc ? (cmp == .orderedAscending) : (cmp == .orderedDescending) }
            case .context:
                if a.contextK != b.contextK { return asc ? (a.contextK < b.contextK) : (a.contextK > b.contextK) }
            case .inputPrice:
                if a.inputPrice != b.inputPrice { return asc ? (a.inputPrice < b.inputPrice) : (a.inputPrice > b.inputPrice) }
            case .outputPrice:
                if a.outputPrice != b.outputPrice { return asc ? (a.outputPrice < b.outputPrice) : (a.outputPrice > b.outputPrice) }
            case .cachePrice:
                let av = a.cachePrice ?? 0
                let bv = b.cachePrice ?? 0
                if av != bv { return asc ? (av < bv) : (av > bv) }
            case .sweBench:
                let av = a.sweScore ?? -1
                let bv = b.sweScore ?? -1
                if av != bv { return asc ? (av < bv) : (av > bv) }
            case .codingLCB:
                let av = a.lcbScore ?? -1
                let bv = b.lcbScore ?? -1
                if av != bv { return asc ? (av < bv) : (av > bv) }
            case .speed:
                let av = a.usage.tokPerSec ?? -1
                let bv = b.usage.tokPerSec ?? -1
                if av != bv { return asc ? (av < bv) : (av > bv) }
            case .usage:
                if a.usage.tokensAll != b.usage.tokensAll { return asc ? (a.usage.tokensAll < b.usage.tokensAll) : (a.usage.tokensAll > b.usage.tokensAll) }
            }
            return asc ? (a.id < b.id) : (a.id > b.id)
        }

        // Single pass for scope counts + discount fingerprint (was two passes).
        var allCount = 0
        var cloudCount = 0
        var localCount = 0
        var freeOpenCount = 0
        var benchmarkedCount = 0
        var activeCount = 0
        var discountFingerprint = 0
        var planCounts: [String: Int] = [:]
        var uncoveredCount = 0

        for row in base {
            allCount += 1
            if row.isLocal {
                localCount += 1
            } else {
                cloudCount += 1
            }
            if row.isFree || row.isLocal {
                freeOpenCount += 1
            }
            if row.sweScore != nil || row.lcbScore != nil {
                benchmarkedCount += 1
            }
            if row.usage.tokensAll > 0 || row.usage.cost > 0 {
                activeCount += 1
            }
            if row.hasDiscount { discountFingerprint += (row.discountPercent ?? 1) }
            if row.planIds.isEmpty {
                uncoveredCount += 1
            } else {
                for id in row.planIds { planCounts[id, default: 0] += 1 }
            }
        }

        var counts: [ModelFilterScope: Int] = [:]
        counts[.all] = allCount
        counts[.cloud] = cloudCount
        counts[.local] = localCount
        counts[.freeOpen] = freeOpenCount
        counts[.benchmarked] = benchmarkedCount
        counts[.active] = activeCount

        let topPicks = computeTopPicks(from: base)

        let elapsedMs = (clock.now - t0) / .milliseconds(1)
        let baseKey = "\(catalog.count)-\(usageModels.count)-\(syntheticModels.count)-\(search)-\(scope.rawValue)-\(planFilter.rawValue)-\(sortColumn.rawValue)-\(sortAscending)-\(discountFingerprint)"

        NSLog("[ModelsPipeline] compute: \(String(format: "%.1f", elapsedMs))ms, base=\(base.count), filtered=\(list.count), picks=\(topPicks.count), plans=\(planDoc.plans.count), input=\(catalog.count)")

        return Result(
            base: base,
            filtered: list,
            scopeCounts: counts,
            planCounts: planCounts,
            uncoveredCount: uncoveredCount,
            localCount: localCount,
            topPicks: topPicks,
            baseKey: baseKey
        )
    }

    /// Selects the top 10 models based on coding/reasoning performance and blended token cost.
    /// Continually reranks dynamically when discounts, promotions, or pricing changes occur.
    static func computeTopPicks(from base: [ModelRow]) -> [TopPickModel] {
        var candidates: [(row: ModelRow, perf: Double, cost: Double, rawScore: Double)] = []
        candidates.reserveCapacity(min(base.count, 200))

        for row in base {
            let idLower = row.id.lowercased()
            // Fast substring pre-checks before the heavier displayName/description work.
            if idLower.contains("x-preview") || idLower.contains("ox-alpha") { continue }
            if row.displayName.lowercased().contains("deprecated") { continue }
            if let d = row.catalog?.description, d.lowercased().contains("deprecated") { continue }

            let swe = row.sweScore.map { ($0 <= 1.0 && $0 > 0) ? $0 * 100.0 : $0 }
            let lcb = row.lcbScore.map { ($0 <= 1.0 && $0 > 0) ? $0 * 100.0 : $0 }
            guard swe != nil || lcb != nil else { continue }

            let perf: Double
            if let s = swe, let l = lcb {
                perf = (s * 0.65) + (l * 0.35)
            } else if let s = swe {
                perf = s
            } else if let l = lcb {
                perf = l
            } else {
                continue
            }

            // Quality floor: candidate must exhibit solid general coding capability
            guard perf >= 35.0 else { continue }

            // The floor stabilizes ranking only. The displayed rate is the actual blend.
            let scoringCost = max(0.04, row.blendedNetCost)

            // Balanced Pareto value scoring function:
            // High capability weighting with frontier premium for SWE/LCB >= 80% (exceptional reasoning & autonomous coding capability),
            // combined with net token pricing efficiency and active prompt cache/promotional discounts.
            let costFactor = log2(1.0 + scoringCost * 2.5) + 1.2
            var perfFactor = pow(perf / 50.0, 2.6)
            if perf >= 83.0 {
                perfFactor *= 2.20 // Premier Frontier Flagship (Astra, Opus 5, Daybreak)
            } else if perf >= 80.0 {
                perfFactor *= 1.35 // Frontier S-tier premium (Sol, Claude 3.7)
            } else if perf >= 75.0 {
                perfFactor *= 1.18
            }

            // Promotional and prompt cache discount incentive: extra bonus boost when active discount is detected
            let discountBonus: Double
            if row.hasDiscount, let disc = row.discountPercent, disc > 0 {
                discountBonus = 1.0 + (Double(disc) / 100.0) * 0.25
            } else if row.netSavingsPercent > 0 {
                discountBonus = 1.0 + (Double(row.netSavingsPercent) / 100.0) * 0.20
            } else {
                discountBonus = 1.0
            }

            let rawScore = (perfFactor * 100.0 / costFactor) * discountBonus
            candidates.append((row, perf, row.blendedNetCost, rawScore))
        }

        candidates.sort {
            if $0.rawScore != $1.rawScore { return $0.rawScore > $1.rawScore }
            return $0.row.id < $1.row.id
        }

        // One pick per model: a free tier, a plan route and the paid route of
        // the same weights are one model, and listing them side by side spent
        // half the picks on one deepseek release.
        var seenWeights: Set<String> = []
        var distinct: [(row: ModelRow, perf: Double, cost: Double, rawScore: Double)] = []
        for item in candidates {
            let weights = ModelCatalog.baseWeightsKey(item.row.usage.model)
                ?? ModelCatalog.baseWeightsKey(item.row.id)
                ?? item.row.usage.model
            guard seenWeights.insert(weights).inserted else { continue }
            distinct.append(item)
            if distinct.count >= 10 { break }
        }
        let top10 = Array(distinct.prefix(10))
        guard let maxScore = top10.first?.rawScore, maxScore > 0 else { return [] }

        return top10.enumerated().map { index, item in
            let rank = index + 1
            let normScore = 75.0 + (item.rawScore / maxScore) * 24.5
            let valueScore = min(99.9, Double(round(normScore * 10) / 10))

            let badge: String
            let badgeColor: String
            if item.row.hasDiscount && (item.row.discountPercent ?? 0) >= 20 {
                badge = item.row.discountLabel ?? "PROMO DEAL"
                badgeColor = "green"
            } else if item.row.isLocal {
                badge = "FREE LOCAL"
                badgeColor = "blue"
            } else if item.perf >= 80.0 {
                badge = "FRONTIER S-TIER"
                badgeColor = "purple"
            } else if item.cost <= 0.35 {
                badge = "VALUE KING"
                badgeColor = "cyan"
            } else if rank == 1 {
                badge = "TOP VALUE"
                badgeColor = "yellow"
            } else if (item.row.lcbScore ?? 0) >= 70.0 {
                badge = "LCB LEADER"
                badgeColor = "orange"
            } else {
                badge = "TOP PICK"
                badgeColor = "cyan"
            }

            var reasonParts: [String] = []
            if let swe = item.row.sweScore {
                reasonParts.append(String(format: "SWE %.1f%%", swe))
            }
            if let lcb = item.row.lcbScore {
                reasonParts.append(String(format: "LCB %.1f%%", lcb))
            }
            if item.row.hasDiscount, let label = item.row.discountLabel {
                reasonParts.append(label)
            }
            if item.row.isFree {
                reasonParts.append("Free/Local")
            } else if item.cost == 0 {
                reasonParts.append("Unpriced")
            } else if item.row.netSavingsPercent > 0 {
                reasonParts.append(String(format: "$%.2f/1M net", item.cost))
            } else {
                reasonParts.append(String(format: "$%.2f/1M", item.cost))
            }
            let reason = reasonParts.joined(separator: " · ")

            return TopPickModel(
                rank: rank,
                row: item.row,
                valueScore: valueScore,
                rawScore: item.rawScore,
                perfScore: item.perf,
                blendedCostPerM: item.cost,
                badge: badge,
                badgeColor: badgeColor,
                reason: reason
            )
        }
    }
}
