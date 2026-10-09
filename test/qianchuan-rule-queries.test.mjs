import { test } from 'node:test';
import assert from 'node:assert/strict';
import { main } from '../src/cli.mjs';
import { pageFactory, AAVID, raw } from './qianchuan-write-helpers.mjs';
import { AVAILABILITY_PATH } from '../src/commands/qianchuan/rule-availability.mjs';
import { RULE_BASE } from '../src/commands/qianchuan/tools-state.mjs';
const ok = data => ({status_code:0,message:'success',data});
const flags = {isForbid:true,isHitLiveR1GrayList:true,isHitLiveR1UgWhiteList:false,isHitLiveR1AwemeWhiteList:false};
async function run(command,args,f) {
    let out='',err='';const code=await main(['qianchuan',command,...args],{env:{},makeTransport:f.make,stdout:{write:s=>{out+=s;}},stderr:{write:s=>{err+=s;}}});
    return {code,out,err,json:()=>JSON.parse(out)};
}
test('native availability: full block, each partial rollout and malformed booleans',async()=>{
    for(const [f,allowed] of [[flags,false],[{...flags,isForbid:false},true],[{...flags,isHitLiveR1UgWhiteList:true},true],[{...flags,isHitLiveR1AwemeWhiteList:true},true],[{...flags,isHitLiveR1GrayList:false},true]]){
        const p=pageFactory(({url,method})=>{assert.equal(method,'GET');assert.equal(url.pathname,AVAILABILITY_PATH);return ok(f);});
        const r=await run('auto-rule-availability',[],p);assert.equal(r.code,0,r.err);assert.equal(r.json().canCreate,allowed);assert.equal(r.json().permissionVerified,false);
    }
    const r=await run('auto-rule-availability',[],pageFactory(()=>ok({...flags,isForbid:'false'})));
    assert.equal(r.code,1);assert.match(r.err,/SCHEMA_MISMATCH/);
});
test('rule creation honors native block both in preview and execution; no POST',async()=>{
    for(const execute of [false,true]){
        const p=pageFactory(({url,method})=>{assert.equal(method,'GET');if(url.pathname===AVAILABILITY_PATH)return ok(flags);return ok({ruleList:[],pagination:{totalNum:'0'},allowMaxCount:'100',advRuleCount:'0'});});
        const r=await run('auto-rule-create',['--spec','docs/examples/qianchuan-rule-spec.json',...(execute?['--execute']:[])],p);
        assert.equal(r.json().platformWrites,0);assert.equal(r.json().availability.canCreate,false);assert.match(r.out,/不再支持新建/);
    }
});
test('native availability rechecked at send time: new rollout block prevents rule creation',async()=>{
    let checks=0;const p=pageFactory(({url,method})=>{assert.equal(method,'GET');if(url.pathname===AVAILABILITY_PATH)return ok(++checks===1?{...flags,isForbid:false}:flags);return ok({ruleList:[],pagination:{totalNum:'0'},allowMaxCount:'100',advRuleCount:'0'});});
    const r=await run('auto-rule-create',['--spec','docs/examples/qianchuan-rule-spec.json','--execute'],p);
    assert.equal(checks,2);assert.equal(r.json().platformWrites,0);assert.match(r.out,/不再支持新建/);
});
for(const type of ['ad','campaign'])test(`target ${type}: signed native read POST, exact IDs, paginated without mutations`,async()=>{
    const key=type==='ad'?'adId':'campaignId', rows=type==='ad'?'adList':'campaignList';
    const p=pageFactory(({url,method,body,headers})=>{
        assert.equal(method,'POST');assert.equal(url.pathname,RULE_BASE+(type==='ad'?'searchAds':'searchCampaigns'));
        assert.equal(body.aavid,AAVID);assert.equal(body.MarGoal,10);assert.equal(body.CampaignType,0);assert.equal(body.CampaignScene,-1);
        assert.deepEqual(body.Status,type==='ad'?[13]:undefined);assert.ok(headers['qc-auth']);assert.equal(headers['X-CSRFToken'],'TEST-token');
        return ok({[rows]:[{[key]:'930000000000010'+body.Page}],pagination:{totalNum:'2'}});
    },{csrf:'TEST-token'});
    const r=await run('auto-rule-targets',['--type',type,'--page-size','1'],p);
    assert.equal(r.code,0,r.err);assert.equal(r.json().returned,2);assert.equal(r.json().complete,true);assert.doesNotMatch(r.out+r.err,/TEST-token/);
});
test('target search HTTP unsupported before transport, and absent Tools SDK stops before search',async()=>{
    let r=await run('auto-rule-targets',['--transport','http'],{make:()=>assert.fail('no transport')});assert.notEqual(r.code,0);assert.match(r.err,/has no HTTP form/);
    const p=pageFactory(()=>assert.fail('no request'),{toolsSdk:false});r=await run('auto-rule-targets',[],p);assert.notEqual(r.code,0);assert.match(r.err,/native Tools CSRF/);
});
test('target search rejects unsafe IDs, malformed lists and repeated pages',async()=>{
    for(const data of [{adList:[{adId:9300000000000000000}],pagination:{totalNum:'1'}},{adList:null,pagination:{totalNum:'0'}}]){
        const r=await run('auto-rule-targets',[],pageFactory(()=>ok(data)));assert.equal(r.code,1);assert.match(r.err,/SCHEMA_MISMATCH/);
    }
    const r=await run('auto-rule-targets',['--page-size','1'],pageFactory(()=>ok({adList:[{adId:'9300000000000101'}],pagination:{totalNum:'2'}})));
    assert.equal(r.code,1,r.err);assert.match(r.err,/same first row/);
});
test('records: Beijing inclusive date boundaries, object/keyword filters and raw row retention',async()=>{
    const p=pageFactory(({url,method})=>{
        assert.equal(method,'GET');assert.equal(url.pathname,RULE_BASE+'runRecordList');
        assert.equal(url.searchParams.get('startTime'),'2026-09-24 00:00:00');assert.equal(url.searchParams.get('endTime'),'2026-09-30 23:59:59');
        assert.equal(url.searchParams.get('objectType'),'3');assert.equal(url.searchParams.get('keyword'),'Example');
        return ok({records:[{ruleId:'123',unknownNativeField:42}],pagination:{totalNum:'1'}});
    });
    const r=await run('auto-rule-records',['--start','2026-09-24','--end','2026-09-30','--type','ad','--keyword','Example'],p);
    assert.equal(r.code,0,r.err);assert.equal(r.json().rows[0].unknownNativeField,42);assert.equal(r.json().stableRecordIdVerified,false);
});
test('per-rule records use exact ID and native endpoint without invented date filters',async()=>{
    const p=pageFactory(({url})=>{assert.equal(url.pathname,RULE_BASE+'runRecordByRuleId');assert.equal(url.searchParams.get('ruleId'),'9300000000000101');assert.equal(url.searchParams.has('startTime'),false);return ok({records:[],pagination:{totalNum:'0'}});});
    const r=await run('auto-rule-records',['--id','9300000000000101'],p);assert.equal(r.code,0,r.err);assert.equal(r.json().returned,0);
});
test('record schema drift is an error, never an empty list',async()=>{
    for(const data of [{records:null,pagination:{totalNum:'0'}},{records:[],pagination:{}},{records:[null],pagination:{totalNum:'1'}}]){
        const r=await run('auto-rule-records',[],pageFactory(()=>ok(data)));assert.equal(r.code,1);assert.match(r.err,/SCHEMA_MISMATCH/);
    }
});
test('invalid query flags are local failures',async()=>{
    for(const [cmd,args] of [['auto-rule-records',['--id','123','--start','2026-09-01']],['auto-rule-records',['--start','2026-02-30']],['auto-rule-records',['--start','2026-09-30','--end','2026-09-01']],['auto-rule-targets',['--type','unknown']],['auto-rule-targets',['--goal','unknown']]]){
        const r=await run(cmd,args,{make:()=>assert.fail('no transport')});assert.equal(r.code,2,r.out+r.err);
    }
});
test('risk wall stops pagination without retries',async()=>{
    const p=pageFactory(()=>raw({sent:true,status:429,text:'',headerNames:[]}));const r=await run('auto-rule-records',[],p);assert.equal(r.code,76);assert.equal(p.sent.length,1);
});
