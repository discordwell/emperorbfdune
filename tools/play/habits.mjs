/** The mouse of 2001 and a construction yard on the move: PORT=8080 node tools/play/habits.mjs */
import { open, check, finish } from './play.mjs';

const { b, p, errs } = await open();
const T = (f, a) => p.evaluate(f, a);
const wait = async ms => { await p.waitForTimeout(ms); await T(() => T.step()); };
const right = async (x, y) => { await p.mouse.move(x, y); await wait(80); await p.mouse.click(x, y, { button: 'right' }); await wait(60); };
// The left button orders, as in 2001
await T(()=>{ const c=ctx.scene.cameraTarget; window.HOME={x:c.x,z:c.z}; window.U=[spawnUnit('ATMongoose',0,c.x-8,c.z+20), spawnUnit('ATInfantry',0,c.x-2,c.z+20), spawnUnit('ATAPC',0,c.x+6,c.z+22)]; ctx.scene.snapTo(c.x,c.z+10); ctx.commandManager.leftOrders=true; }); await p.waitForFunction(()=>U.every(e=>T.at(e))); await wait(300);
let q=await T(()=>T.at(U[1])); await p.mouse.click(q.x,q.y); await wait(50); check('left selects', (await T(()=>T.sel())).join()==='ATInfantry');
q=await T(()=>T.at(U[2])); await p.mouse.click(q.x,q.y); await T(()=>T.step()); check('left on the transport boards', await T(()=>ctx.commands.routeOf(U[1])?.type)==='enter');
q=await T(()=>T.at(U[0])); await p.mouse.click(q.x,q.y); await wait(50); check('left on another chooses it', (await T(()=>T.sel())).join()==='ATMongoose');
await p.mouse.click(q.x+80,q.y-20); await T(()=>T.step()); check('left on the ground sends it', await T(()=>T.go(U[0]).a)===1);
await right(q.x+80,q.y-20); check('right lets go', (await T(()=>T.sel())).length===0);
await T(()=>{ ctx.commandManager.leftOrders=false; ctx.scene.snapTo(HOME.x,HOME.z); }); await wait(80);
// A construction yard packs up and settles again
await T(()=>{ const y=[..._ecsRefs.buildingQuery(ctx.game.getWorld())].find(e=>T.name(e)==='ATConYard'&&_ecsRefs.Owner.playerId[e]===0); window.Y=y; ctx.scene.snapTo(_ecsRefs.Position.x[y],_ecsRefs.Position.z[y]); }); await wait(80);
q=await T(()=>T.at(Y)); await p.mouse.click(q.x,q.y); await wait(50);
await p.keyboard.press('d'); await wait(100); check('D packs the yard up', (await T(()=>T.sel())).join()==='MCV', await T(()=>T.sel())); 
await right(q.x-40,q.y+230); await T(()=>T.run(400)); 
await p.keyboard.press('d'); await wait(100); await T(()=>T.run(300)); check('and D sets it up again', await T(()=>[..._ecsRefs.buildingQuery(ctx.game.getWorld())].some(e=>T.name(e)==='ATConYard'&&_ecsRefs.Health.current[e]>0&&_ecsRefs.Owner.playerId[e]===0)));
check('no errors on the page', errs.length === 0, errs.slice(0, 5));
await finish(b);
