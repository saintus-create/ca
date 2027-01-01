import assert from 'node:assert/strict'
import { existsSync, readFileSync } from 'node:fs'
import { resolve, dirname } from 'node:path'
import { loadDataset, loadManifest, searchCorpus } from '../lib/corpus-search.ts'
import { lookupSectionContent, searchFormsContent, searchBillsContent, billDetailContent } from '../lib/dataset-search.ts'
import { namedSections, checkAnswer, EvidenceRegistry } from '../lib/research-evidence.ts'
import { statuteVersion } from '../lib/statute-version.ts'
import { parseOfficialStatutes } from '../lib/official-statutes.ts'
import { requestCredentials } from '../lib/request-credentials.ts'
import { serverKeysAllowed } from '../lib/public-api.ts'
import { calculateDeadline, judicialHolidays } from '../lib/deadlines.ts'
import { readJsonObject, DATASET_PATTERN } from '../lib/validate.ts'

process.env.CA_LIVE_STATUTES = 'false'
const manifest = await loadManifest()
let total = 0
for (const dataset of manifest.datasets) {
  const records = await loadDataset(dataset.file)
  assert.equal(records.length, dataset.rows, dataset.file)
  total += records.length
}
assert.equal(total, manifest.datasets.reduce((n,d)=>n+d.rows,0))
// Vercel packages server functions from these traces; local tests alone do
// not exercise the case where public CDN assets are absent from the function.
const expectedAssets = ['manifest.json', ...Object.values(manifest.assets).flat()].map(p => resolve('public/corpus', p))
for (const route of ['corpus-search', 'corpus-export', 'open-researcher']) {
  const trace = resolve('.next/server/app/api', route, 'route.js.nft.json')
  if (!existsSync(trace)) continue // unit-only invocations before build
  const files = new Set(JSON.parse(readFileSync(trace,'utf8')).files.map(p => resolve(dirname(trace),p)))
  const missing = expectedAssets.filter(p => !files.has(p))
  assert.equal(missing.length, 0, route + ' missing corpus assets: ' + missing.slice(0,3).join(', '))
}
console.log('Verified all ' + manifest.datasets.length + ' collections and ' + total.toLocaleString() + ' records against manifest hashes and row counts.')

assert.deepEqual(namedSections('Family Code §§ 6203, 6211, and 6320; Civ. Code § 2924f.'), [
  {code:'FAM',section:'6203'},{code:'FAM',section:'6211'},{code:'FAM',section:'6320'},{code:'CIV',section:'2924f'}
])
assert.deepEqual(namedSections('Cal. Const. art. I, § 1'), [{code:'CONS',section:'art. I, § 1'}])
assert.deepEqual(namedSections('CONS 1'), [])
assert.match((await lookupSectionContent('CONS','1')).content,/include an article/)
assert.match((await lookupSectionContent('CONS','art. I, § 1')).content,/Cal\. Const\. art\. I, § 1/)
assert.equal((await searchCorpus('CACI 400','CACI',1))[0].citation,'CACI No. 400')
assert.equal((await searchCorpus('employment at will termination notice',undefined,1))[0].citation,'LAB § 2922')
assert.equal((await searchCorpus('security deposit',undefined,1))[0].citation,'CIV § 1950.5')

for (const id of ['FL-116', 'DV-117', 'DV-205']) {
  const hits = await searchCorpus(id, undefined, 5)
  assert.equal(hits.length, 1)
  assert.equal(hits[0].citation, id)
  assert.match(hits[0].versionStatus, /Effective: January 1, 2027/)
  assert.match((await searchFormsContent(id)).content, /January 1, 2027/)
}
assert.match((await searchCorpus('FL-116'))[0].versionStatus, /Not designated mandatory/)
assert.match((await searchCorpus('DV-117'))[0].title, /Order on Request to Serve Papers in a Different Way/)
assert.deepEqual(await searchCorpus('DV-9999'), [])
assert.match((await searchFormsContent('DV-9999')).content, /No Judicial Council forms matched/)
assert.deepEqual(await searchCorpus('2027–2028 AB 5'), [])
assert.match((await searchBillsContent('2027–2028 AB 5')).content, /not 2027–2028/)
assert.match((await billDetailContent('AB 5','status')).content,/Specify the legislative session/)
assert.match((await billDetailContent('AB 5','status',{sessionYear:'20272028'})).content,/202720280AB5/)
const versions = (await loadDataset('law/FAM.jsonl.gz')).filter(r => r.citation === 'FAM § 2040')
assert.equal(versions.length, 2)
assert.deepEqual(versions.map(r => statuteVersion(r,'2026-12-31').state), ['operative-in-snapshot','not-yet-operative'])
assert.deepEqual(versions.map(r => statuteVersion(r,'2027-01-01').state), ['expired-in-snapshot','operative-in-snapshot'])
const registry = new EvidenceRegistry()
registry.annotate((await lookupSectionContent('FAM','2040')).content,'lookup_section')
assert.equal(registry.sources.filter(s=>s.label==='FAM § 2040').length,2)
registry.add('CIV § 1714','An unrelated retrieved source text.','lookup_section')
assert.ok(checkAnswer('Civil Code section 1714 establishes a rule [S1].',registry.sources))
const preview = registry.add('Search result','A search engine summary that is not a legal authority.','search preview')
assert.ok(checkAnswer('A rule [S1]. A second claim [S'+preview.id+'].',registry.sources))

const example = '<div id="single_law_section"><div id="codeLawSectionNoHead"><h4>Code of Civil Procedure - CCP</h4><font><h6>1005.</h6><p>A synthetic first paragraph, not real law.</p><i>Effective January 1, 2027.</i></font></div></div>'
assert.equal(parseOfficialStatutes(example,'CCP','1005','2027-01-01T00:00:00Z').length,1)
assert.equal(parseOfficialStatutes(example,'CIV','1005','2027-01-01T00:00:00Z').length,0)
assert.equal(parseOfficialStatutes(example,'CCP','100','2027-01-01T00:00:00Z').length,0)
assert.equal(parseOfficialStatutes(example.replace('<i>','<table><tr><td>table</td></tr></table><i>'),'CCP','1005','2027-01-01T00:00:00Z').length,0)

assert.equal(requestCredentials(new Headers({'X-LLM-API-Key':'sk-or-test'})).value.provider,'openrouter')
assert.equal(requestCredentials(new Headers({'X-LLM-API-Key':'sk-or-test','X-LLM-Provider':'sarvam'})).ok,false)
assert.equal(requestCredentials(new Headers({'X-LLM-API-Key':'vck_example','X-LLM-Provider':'vercel'})).value.provider,'vercel')
assert.equal(requestCredentials(new Headers(),{apiKey:{secret:'invalid'}}).ok,false)
assert.equal(DATASET_PATTERN.test('FAM_CASES'),true)
assert.equal(DATASET_PATTERN.test('WP-DIGEST'),true)
assert.equal((await readJsonObject(new Request('https://example.test',{method:'POST',body:'x'.repeat(1025)}),{maxBytes:1024})).ok,false)
const oldEnv = process.env.NODE_ENV, oldFlag = process.env.CA_ENABLE_SHARED_KEYS
process.env.NODE_ENV='production'; delete process.env.CA_ENABLE_SHARED_KEYS; assert.equal(serverKeysAllowed(),false)
process.env.CA_ENABLE_SHARED_KEYS='true'; assert.equal(serverKeysAllowed(),true)
if (oldEnv === undefined) delete process.env.NODE_ENV; else process.env.NODE_ENV=oldEnv
if (oldFlag === undefined) delete process.env.CA_ENABLE_SHARED_KEYS; else process.env.CA_ENABLE_SHARED_KEYS=oldFlag

const appeal = {date:'',case_type:'unlimited_civil',entry_date:'2027-01-04',clerk_service_date:'2027-01-25',party_service_date:null,no_special_extension:true}
assert.match(await calculateDeadline('appeal_notice',appeal),/Conditional date: 2027-03-26/)
assert.match(await calculateDeadline('appeal_notice',{...appeal,case_type:'limited_civil'}),/Conditional date: 2027-02-24/)
assert.match(await calculateDeadline('appeal_notice',{...appeal,clerk_service_date:undefined}),/withheld/)
assert.match(await calculateDeadline('appeal_notice',{...appeal,clerk_service_date:null}),/Conditional date: 2027-07-06/)
assert.match(await calculateDeadline('appeal_notice',{...appeal,no_special_extension:false}),/withheld/)
assert.match(await calculateDeadline('ud_answer',{date:'2026-12-01',service_method:'address_confidentiality'}),/Conditional date: 2026-12-22/)
assert.match(await calculateDeadline('ud_answer',{date:'2026-12-01'}),/withheld/)
assert.match(await calculateDeadline('rent_demand_3day',{date:'2026-12-03'}),/notice expiration, not filing date/)
assert.match(await calculateDeadline('rent_demand_3day',{date:'2026-02-30'}),/withheld/)
assert.match(await calculateDeadline('rent_demand_3day',{date:'2029-01-01'}),/withheld/)
assert.ok(judicialHolidays(2027).has('2027-04-09'))
assert.ok(judicialHolidays(2027).has('2027-11-26'))
assert.ok(judicialHolidays(2027).has('2027-12-31'))
assert.ok(!judicialHolidays(2027).has('2027-03-31'))
console.log('Production legal and trust-boundary regressions passed.')
