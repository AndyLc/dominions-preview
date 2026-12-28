// Wild settlements share the landmark material, sun pass and local coordinates.
import { MAGIC_PATHS } from '../data/constants.js';
import { getWork } from '../data/buildings.js';
import { Mason } from './landmarks.js';

const { sin, cos, PI } = Math;
const tau = PI * 2;
const wood = '#73513a', bark = '#48352b', drift = '#98836a', ash = '#393331';
const shale = '#625f59', flint = '#77736a', chalk = '#b5aa90', iron = '#403e3d';
const voidBlack = '#130f10', ivory = '#d8c8a2', ember = '#ff8832', ice = '#a3def2';
const ring = (n, fn) => Array.from({length:n}, (_,i) => fn(i*tau/n, i));

class Home extends Mason {
  // A thin, two-sided panel seen from the south. Points run counterclockwise.
  panel(points, color, surface = 0, thickness = .44) {
    this.loft(points.map(([x,y,z]) => [x,y,z-thickness]), points, color, surface);
  }

  crag(x, z, y, r, h, color, lean = 0, crown = .32) {
    const rim = (k, t) => ring(r < 9 ? 4 : 6, (a,i) => {
      const d = r*k*(1+.18*sin(i*13.8+x+z));
      return [x + lean*t + d*sin(a), y + h*t*(1+.11*cos(i*2.5+x)), z + d*cos(a)*.84];
    });
    const ledge = rim(.86,.61);
    this.loft(rim(1,0),ledge,color);
    this.loft(ledge,rim(crown,1),color);
  }

  groundPatch(look, elevation) {
    const scorched = look === 'portal' || look === 'rift' || this.ruined;
    const earth = scorched ? '#3d3430' : look === 'mire' ? '#232b27' :
      look === 'shire' || look === 'grove' ? '#64603b' : '#6c5844';
    const rim = ring(14, (a,i) => {
      const d = 31 + 2.6*sin(i*3.81 + this.tile.id);
      return [d*sin(a),0,d*.81*cos(a)];
    });
    // Sink the skirt into the sampled slope, rather than re-grading the world
    // each time a scout discovers a camp or an old site disappears.
    const foot = rim.map(([x,,z]) => {
      const [wx,,wz] = this.position(x*1.15,0,z*1.15);
      return [x*1.15, Math.min(-3,(elevation(wx,wz)-this.ground)/this.scale-2), z*1.15];
    });
    this.loft(foot,rim,earth);
    for (let i=0; i<6; i++) {
      const a = i*2.4+this.tile.id;
      this.round(30*sin(a),24*cos(a),-3,3.8+1.4*sin(i),1.7,4.2+cos(a),
        scorched ? ash : i%3 ? earth : shale,4,0,1.5*sin(i));
    }
  }

  cave(look) {
    const web = look === 'web', great = look === 'lair';
    const h = great ? 37 : web ? 30 : 18, w = great ? 13 : 10;
    this.crag(-6,-11,-3,18,h+6,shale,6);
    this.crag(10,-8,-3,17,h*.93,flint,-3);
    for (const k of [-1,1]) {
      this.crag(k*(w+7),5,-4,12,h+(k<0?6:0),k<0 ? flint : shale,-k*5,.53);
      this.crag(k*25,12,-3,8,h*.44,'#857c6a',-k*4);
    }
    // The recess tips back into the rock, so its floor reads from overhead.
    this.panel([[-w-2,0,19],[w+2,0,19],[w,h*.33,14],[w*.57,h*.66,9],
      [-w*.56,h*.67,9],[-w,h*.33,14]],voidBlack,0,2);
    this.crag(-2,6,h*.57,w+5,h*.29,flint,3,.56);
    for (const k of [-1,1]) {
      this.crag(k*(w+2),13,-2,6,h*.53,shale,k*2);
      this.crag(k*(w-1),17,-2,4,h*.21,'#514b40',-k*3);
    }
    if (web) {
      const silk = '#d4d2bd', hub = [-6,15,18];
      const spokes = [[-21,32,11],[-6,30,6],[12,25,12],[20,21,17],
        [10,4,20],[-4,1,23],[-18,6,21],[-24,21,16]];
      for (const end of spokes) this.beam(hub,end,.56,silk,.16);
      for (const t of [.35,.66,.86]) {
        const pts = spokes.map(p => p.map((v,i) => hub[i]+(v-hub[i])*t));
        pts.forEach((p,i) => this.beam(p,pts[(i+1)%pts.length],.42,silk,.08));
      }
      for (const [x,y,z] of [[13,11,17],[-19,15,18],[4,6,21]]) {
        this.beam([x,y+7,z],[x-2,27,z-7],.76,silk);
        this.round(x,z,y,1,3,5,chalk,6);
        this.round(x,z,y+5,3,.65,5,silk,6);
      }
    } else if (great) {
      for (let i=0; i<3; i++) {
        this.beam([12+i*3,28-i,14],[17+i*3,15+i,18],1.5,'#924329');
        this.beam([12+i*3,28-i,14.6],[17+i*3,15+i,18.6],.68,voidBlack);
        this.round(-7+i*6,12,16+i%2*2,.14,2,6-i%2*2,shale,5);
      }
      this.beam([-22,2,17],[-5,2,24],2,ivory);
      for (let i=0; i<5; i++) {
        const x = -21+3*i, z = 17+1.2*i;
        this.beam([x,2,z],[x,6,z-2],1.35,ivory);
        this.beam([x,6,z-2],[x+1,9-i*.7,z+1],1.15,ivory);
      }
    } else {
      this.tree(-13,-10,23);
      for (let i=0; i<5; i++) {
        const x = -18+i*8, y = 13+2*sin(i*4), dx = 4*cos(i*2);
        this.beam([-12,18,-9],[x+dx,17,7],2.5,bark,-3);
        this.beam([x+dx,17,7],[x,y,16],1.7,bark,-3);
        this.beam([x,y,16],[x-dx,6+3*cos(i),18],1.1,wood,-3);
        this.beam([x,y,16],[x+4,9,17],.68,bark,-3);
      }
      for (let i=0; i<5; i++) {
        const x = 11*sin(i*4), z = 18+4*cos(i*5);
        this.beam([x,1,z],[x+5,1.2,z+3*sin(i)],1.35,ivory);
        this.round(x,z,.25,1.4,.94,2,ivory,5);
      }
    }
  }

  nest() {
    for (const [x,z,r,h] of [[-6,-8,16,40],[13,4,12,28],[-17,10,10,19],[2,14,7,12]]) {
      const clay = '#8d5e43';
      this.round(x,z,-3,r,r*.58,h*.45+3,clay,7,0,1);
      this.round(x+1,z,h*.45,r*.58,r*.35,h*.55,'#a57750',7,0,-3);
      this.round(x-2,z,h,r*.23,r*.23,.4,voidBlack,7);
      for (let i=0; i<3; i++) {
        const a = i*1.6-1.6;
        this.round(x+r*.61*sin(a),z+r*.61*cos(a),0,r*.38,.8,h*(.57+.17*cos(i+x)),clay,5,0,-r*.4*sin(a));
      }
      this.panel(ring(7,a => [x-r*.075+r*.14*cos(a),h*(.69+.11*sin(a)),z+r*(.447-.046*sin(a))]),voidBlack,0,1.7);
    }
  }

  stakes(count, h) {
    for (let i=0; i<count; i++) {
      const a = .65+(tau-1.3)*i/(count-1), x = 29*sin(a), z = 24*cos(a);
      const top = h + 1.65*cos(i*4), tilt = 1.4*sin(i*2.5);
      this.round(x,z,-2,2,1.6,top+2,i%3 ? wood : bark,4,-3,tilt);
      this.round(x+tilt,z,top,1.6,0,3.8,drift,4,0,tilt*.36);
    }
  }

  tent(x,z,r,h,turn,hide) {
    this.house = {cx:x,cz:z,turn};
    const crown = [x-1,h,z-2];
    const skirt = ring(8,(a,i) => [x+r*sin(a),i%2 ? .15 : 1.3,z+r*cos(a)]);
    const seam = ring(8,(a,i) => [x-1+r*.51*sin(a),h*(.42+.04*sin(i)),z-1+r*.51*cos(a)]);
    this.loft(skirt,seam,hide);
    this.loft(seam,[crown],hide);
    this.panel([[x-r*.45,0,z+r*.95],[x+r*.45,0,z+r*.95],[x,h*.68,z+r*.34]],voidBlack);
    for (const k of [-1,1]) {
      this.beam([x+k*r*.47,0,z+r],[x-k*2,h+4,z-2],1.3,drift,-3);
      this.beam([x+k*(r+3),0,z+2],[x+k*r*.48,h*.42,z-1],.68,chalk);
    }
    this.house = null;
  }

  fire(x,z) {
    for (const k of [-1,1]) {
      this.beam([x-6,1,z-k*3],[x+6,1,z+k*3],2.4,ash,-3);
      this.round(x+k,z,1,2.8,0,6+k*2,'#f65c20',5,1.25,k*2);
    }
    this.round(x,z+1.5,1,2,0,6,'#ffce69',5,1.4);
    this.light(x,5,z,24,ember);
    this.light(x,8,z,-10,'#99887c');
  }

  camp(large) {
    this.stakes(large ? 32 : 12,large ? 10 : 6);
    this.tent(-5,-10,large ? 15 : 12,large ? 32 : 23,.22,'#b18b61');
    this.tent(-16,6,10,18,.65,'#89533d');
    if (large) this.tent(15,-3,12,25,-.63,'#934634');
    else this.tent(12,1,8,14,-.34,'#797249');
    this.fire(0,11);
    if (!large) {
      this.beam([-8,0,11],[1,14,11],1.3,wood,-3);
      this.beam([8,0,11],[-1,14,11],1.3,wood,-3);
      this.round(0,11,7,3,4,4,iron,7);
      return;
    }
    this.round(13,14,0,2.5,1.7,36,bark,6,-3,-2);
    this.beam([2,27,14],[21,29,14],2.1,drift,-3);
    for (const [x,y] of [[4,24],[12,34],[20,26]]) {
      this.round(x,15,y,2,3,4,ivory,6);
      this.block(x,15,y-2,3,3,2.1,chalk);
      for (const k of [-1,1]) this.block(x+k,17.3,y+1,1.35,1,1.4,voidBlack);
    }
  }

  cart(x,z,ore) {
    this.block(x,z,3,12,8,6,ore ? iron : wood,0,-3,1.26);
    for (const k of [-1,1]) {
      this.block(x+k*4,z,3,1,10.4,6,ore ? drift : iron);
      for (const s of [-1,1]) {
        this.panel(ring(8,a => [x+k*4+3.6*cos(a),3+3.6*sin(a),z+s*5.6]),ash,0,1);
        this.block(x+k*4,z+s*5.7,2,2,2.3,2,drift);
      }
    }
    if (ore) for (let i=0; i<5; i++) this.crag(x-5+i*2.5,z+sin(i),8,2.8,4,i%2 ? flint : '#a77b48');
    else this.block(x,z,9,10,8,6,'#ac936e',0,0,.73);
  }

  hideout() {
    for (const x of [-21,-9]) for (const z of [-12,0]) {
      this.beam([x,0,z],[x,34,z],2,wood,-3);
      this.beam([x,5,z],[-30-x,22,z],1.4,bark,-3);
    }
    this.block(-15,-6,22,17,16,2,drift,0,-3);
    this.block(-15,-6,26,17,16,4,wood,0,-3);
    this.block(-15,-6,34,20,19,6,'#8e6445',0,0,.18);
    for (const x of [3,17]) {
      this.loft([[x-7,0,-17],[x-7,15,1],[x+7,15,1],[x+7,0,-17]],
        [[x-7,1,-18],[x-7,16,0],[x+7,16,0],[x+7,1,-18]],x===3 ? '#83754f' : '#a37854');
      for (const k of [-1,1]) this.beam([x+k*6,0,2],[x+k*6,18,0],1.5,bark,-3);
    }
    this.cart(-13,12,false);
    this.cart(16,10,false);
    this.fire(1,13);
  }

  delve() {
    for (const k of [-1,1]) {
      this.crag(17*k,-4,-6,16,39+5*k,flint,-6*k,.54);
      this.crag(23*k,7,-4,10,20,shale,-2*k);
      this.block(k*12,7,0,8,10,25,shale,0,-1);
      for (const y of [0,20]) this.block(k*12,8,y,10,11,4,chalk,0,-1);
      this.block(k*13,14,11,3.2,3,6,ember,0,1.2);
      this.block(k*13,14,17,5,5,3,iron,0,0,.52);
      this.light(k*13,14,16,15,ember);
      this.block(k*4,17,0,1,18,1.2,iron);
    }
    this.crag(0,-10,0,18,42,shale,-4,.47);
    this.block(0,6,0,17,4,22,voidBlack);
    this.block(0,8,24,35,12,5,chalk,0,-1);
    this.block(0,8,29,17,12,5,flint,0,-1,.54);
    for (const k of [-1,1]) this.beam([k*5,27,14.4],[0,32,14.4],2,'#b09251');
    this.cart(5,19,true);
  }

  crypt() {
    this.block(0,-5,-2,33,26,7,shale,0,-1,.86);
    this.block(0,-5,5,26,21,16,'#858681',0,-1);
    this.block(0,-5,21,32,25,3,chalk,0,-1);
    this.block(0,-5,24,30,23,7,'#494f50',0,-2,.39);
    for (const k of [-1,1]) this.block(k*9,6,4,4,5,17,flint,0,-1);
    this.block(0,7,4,11,2,14,voidBlack);
    this.block(0,8.2,4,7,1,11,'#75a1ae',0,.39);
    for (const x of [-2,0,2]) this.block(x,9,4,.86,.8,12,iron);
    this.light(0,7,10,22,ice);
    for (let i=0; i<4; i++) this.block(0,16-i*2,0,14,3,i+1,flint);
    for (let i=0; i<9; i++) {
      const a = i*2.4+.46, x = 23*sin(a), z = 18*cos(a);
      if (Math.abs(x)<9) continue;
      this.beam([x,-1,z],[x+3*sin(i),8+3*cos(i),z+1],4.6,chalk,-1);
      if (i%2) this.block(x+sin(i),z,5,9,3,2,flint);
    }
  }

  portal() {
    const pt = (a,r) => [r*sin(a),21+r*cos(a),-3];
    for (let i=0; i<16; i++) {
      if (i===2 || i===15) continue;
      const a = i*PI/8;
      this.beam(pt(a+.014,19),pt(a+.38,19),8+2*cos(i*4),'#30282a',-1);
      this.beam(pt(a,14.7),pt(a+.38,14.7),1.4,'#ed4319',1.2);
    }
    for (const k of [-1,1]) {
      this.crag(k*20,-3,-3,11,24,'#473739',-3*k);
      this.crag(k*15,9,-3,6,15,'#34292b',3*k);
    }
    this.panel([[0,1,1],[7,14,-2],[4,30,-1],[-1,38,-5],[-7,22,-3],[-6,11,0]],'#961309',1);
    const cut = [[-2,3,2],[2,16,1],[-2,23,0],[1,34,0]];
    for (let i=1; i<cut.length; i++) this.beam(cut[i-1],cut[i],2.6,'#ff6e1b',1.42);
    this.light(0,18,4,51,'#ff3615');
  }

  rift() {
    for (let i=0; i<7; i++) {
      const a = i*tau/7+.23*cos(i*4), x = 22*sin(a), z = 17*cos(a);
      this.crag(x,z,-2,8,6+4*sin(i),shale,4*sin(a));
      const mid = [x*.57+4,1,z*.57], fork = [x-3,1,z+4];
      this.beam([0,1,0],mid,2.3,ice,1.24);
      this.beam(mid,fork,1.5,ice,1.16);
      this.beam(fork,[1.32*x,1,1.3*z],.88,ice,1.16);
      this.crag(x*.72,z*.72,11+(i*13)%22,3+i*.5,6+i,flint,3*cos(a));
    }
    this.crag(0,0,0,8,5,ice,-3);
    for (const k of [-1,1]) this.beam([0,2,0],[k*4,14+k*3,-4],1.8,ice,1.27);
    this.light(0,13,3,46,ice);
  }

  egg(x,z,y,r) {
    this.round(x,z,y,r*.65,r,r*.85,chalk,5);
    this.round(x,z,y+r*.85,r,r*.66,r*1.07,ivory,5);
    this.round(x,z,y+r*1.92,r*.66,0,r*.45,ivory,5);
  }

  eyrie() {
    this.crag(-4,-4,-6,19,55,flint,5,.43);
    this.crag(13,-2,-5,12,35,shale,-4);
    this.crag(-17,6,-4,11,25,shale,2);
    this.round(1,-4,42,10,18,8,bark,9,-3);
    for (let i=0; i<30; i++) {
      const a = i*2.4, y = 45+i*.3, r = 15+i*.14;
      this.beam([1+r*sin(a),y,-4+r*cos(a)],[1+r*sin(a+1.4),y+3*cos(i),-4+r*cos(a+1.4)],
        1.8+i%3*.36,[wood,bark,drift][i%3],-3);
    }
    for (const x of [-5,1,6]) this.egg(x,-4+4*sin(x),49,3.55);
  }

  wreck(reef) {
    if (reef) {
      for (const [x,z,h] of [[-17,-10,32],[3,-12,18],[22,3,25],[-23,14,13]]) {
        this.crag(x,z,-6,11,h+6,'#434c4c',6);
        this.crag(x-6,z+5,-4,7,h*.6,'#5c6461',4);
      }
    } else {
      const hull = [[-23,7],[-12,14],[12,14],[24,7],[12,0],[-12,0]];
      this.loft(hull.map(([x,z])=>[x*.8,-2,z]),hull.map(([x,z])=>[x,7+Math.abs(x)*.18,z]),wood,-3);
      this.block(0,7,9.5,26,12,1,bark);
      this.beam([-5,1,7],[-3,38,7],2,bark,-3);
      this.beam([-18,33,7],[11,31,7],1.7,wood,-3);
      for (const x of [-16,-8,0]) {
        const y = 32-(x+8)*.07;
        this.panel([[x+2,14,9],[x+9,16,9],[x+8,24,12],[x,23,12]],chalk);
        this.panel([[x,23,12],[x+8,24,12],[x+8,y-.56,7],[x,y,7]],ivory);
      }
      for (const x of [8,16,22]) {
        this.block(x,-9,0,7,8,7,wood,0,-3);
        this.beam([x-3,1,-4],[x+3,7,-4],1.3,drift);
      }
      this.round(15,-5,0,1.2,.84,35,bark,5);
      this.block(22,-5,24,15,1,10,voidBlack);
      for (const k of [-1,1]) this.beam([22+k*4,25,-4],[22-k*4,29,-4],1,ivory);
      this.block(22,-4,28,4,2,4,ivory);
    }
    for (let i=0; i<7; i++) {
      const x = -16+5*i;
      for (const k of [-1,1]) {
        this.beam([x,-2,7],[x+1,reef ? 11+6*cos(i*2.6+k) : 9,7+k*8],reef ? 2.3 : 1.25,drift,-3);
      }
    }
    if (reef) {
      this.beam([2,-2,6],[13,27,6],2.4,wood,-3);
      this.beam([-18,4,11],[14,1,12],2.7,bark,-3);
      this.beam([-13,2,3],[17,5,2],2.2,bark,-3);
    }
  }

  tree(x,z,h) {
    const bend = 4*sin(x);
    this.round(x,z,-2,5,3,h*.57+2,bark,6,-3,bend);
    this.round(x+bend,z,h*.57,3,1,h*.43,wood,5,-3,-bend*2);
    for (const k of [-1,1]) {
      const joint = [x+k*h*.26,h*.76,z+3*k];
      this.beam([x+bend,h*.48,z],joint,2.3,bark,-3);
      this.beam(joint,[x+k*h*.32,h*(1+.2*k),z-2],1.4,wood,-3);
      this.beam(joint,[x+k*h*.44,h*.83,z+5*k],1.2,bark,-3);
      this.beam([x,6,z],[x+k*9,0,z+4],2.5,bark,-3);
    }
  }

  mire() {
    this.tree(-19,-5,21);
    this.tree(19,4,13);
    for (let i=0; i<11; i++) {
      const a = i*.47;
      this.round(13*sin(a),-4+11*cos(a),-2,7,4,7+4*sin(a*.68),'#586040',6);
    }
    for (let i=0; i<5; i++) this.egg(4+6*sin(i*2.4),12+5*cos(i*2.4),0,2.9);
    for (let i=0; i<17; i++) {
      const x = 24*sin(i*2.4), z = 17*cos(i*2.4);
      this.round(x,z,0,1.65,0,7+i%5,'#928449',4,0,3*sin(i));
    }
  }

  shire() {
    this.stakes(30,5);
    for (const [x,z,r] of [[-10,-6,16],[12,2,12]]) {
      this.round(x,z,-2,r,r*.88,15,'#a8825b',10,-1);
      this.round(x,z,12,r*1.13,r*.63,6,'#60633c',9,0,1.5);
      this.round(x+1.5,z,18,r*.63,r*.27,3,'#797e43',9,0,-2);
      this.block(x-5,z,16,4,4,10,shale,0,-1);
      this.light(x-5,26,z,-9,'#b1a395');
      for (const [d,c] of [[5.8,drift],[4.7,'#463823']]) {
        this.panel(ring(12,a=>[x+d*cos(a),5+d*sin(a),z+r+(d<5 ? .8 : 0)]),c,-3,2);
      }
      for (const k of [-1,1]) {
        this.block(x+k*7.5,z+r*.76,6,3.3,3,4,'#ffbc50',k*.5,1.1);
        this.light(x+k*7.5,8,z+r,11,ember);
      }
    }
    for (let i=0; i<4; i++) {
      this.block(-16+i*3.3,14,0,2.7,11,1.5,bark);
      for (let j=0; j<3; j++) this.round(-16+i*3.3,10+j*3.6,1,1.1,1.7,2.4,'#879149',5);
    }
  }

  grove() {
    this.tree(-16,-8,35);
    this.tree(13,-11,30);
    for (let i=0; i<9; i++) {
      const a = i*tau/9+.36, x = 21*sin(a), z = 17*cos(a);
      this.beam([x,-2,z],[x-2*sin(a),14+6*sin(i*4),z-2*cos(a)],6.6,i%3 ? flint : chalk);
      const pt = [x*.52,6+(i*7)%19,z*.53];
      this.round(pt[0],pt[2],pt[1],1,.45,1.8,'#beed8a',5,1.3);
      this.light(...pt,13,'#95dc6f');
    }
  }

  temple() {
    const marble = '#ded6c0', gilt = '#d8ab5f';
    for (let i=0; i<3; i++) this.round(0,0,i*2,24-i*2,24-i*2,2,i ? marble : chalk,12,-1);
    for (let i=0; i<8; i++) {
      const a = (i+.5)*PI/4, x = 15*sin(a), z = 15*cos(a);
      this.round(x,z,6,2.4,1.9,19,marble,7);
      for (const y of [6,23]) this.block(x,z,y,5.8,5.8,2,chalk,a);
    }
    this.round(0,0,25,20,20,3,marble,12,-1);
    this.round(0,0,28,21,21,1,gilt,12);
    this.round(0,0,29,20,12,6,chalk,12,-2);
    this.round(0,0,35,12,3,3,marble,12);
    this.round(0,0,38,2.6,0,6,gilt,6);
    this.round(0,0,6,6,5,6,chalk,8,-1);
    this.crystal(0,0,12,3,9,'#ffcf65');
    this.light(0,14,6,28,'#fff2aa');
  }

  hut(x,z,w,d,h,turn,thatch = '#8a6b45') {
    this.block(x,z,-2,w,d,h+2,'#8f7a5d',turn,-1);
    this.block(x,z,h,w*1.28,d*1.28,h*.95,thatch,turn,-3,.2);
    this.block(x+sin(turn)*d*.5,z+cos(turn)*d*.5,0,w*.26,1.2,h*.72,voidBlack,turn);
  }

  farm() {
    for (let row=0; row<2; row++) for (let i=0; i<6; i++) {
      const x = -25+i*6.4+row*8, z = 3+row*13-2*sin(i);
      this.block(x,z,-1,4.8,11.5,2.6,(i+row)%3 ? '#a98f45' : '#6f7b3b',.08,-3,.86);
      if ((i+row)%3) for (const k of [-1,0,1]) this.round(x,z+k*3.7,1.2,1.9,.5,3.2,'#c6a751',5,-3);
    }
    this.hut(-13,-13,15,11,9,.16);
    this.hut(9,-14,10,9,6.5,-.3,'#6f5a3c');
    this.round(23,-8,-1,4,0,10,'#c0a057',7,-3);
    for (let i=0; i<7; i++) this.beam([-29+i*10,-1,24],[-29+i*10,5,24],1.3,drift,-3);
    this.beam([-29,3.6,24],[31,3.6,24],.9,wood,-3);
  }

  pit() {
    this.crag(-10,-13,-4,17,24,shale,3,.5);
    this.crag(13,-12,-4,14,17,flint,-3,.5);
    this.block(-1,1,-1,24,16,1.6,'#2b2522');
    for (const k of [-1,1]) this.beam([-1+k*9,0,7],[-1+k*2,29,-1],2.1,wood,-3);
    this.beam([-1,29,-9],[-1,29,9],2.2,bark,-3);
    this.beam([-1,28,3],[-1,4,3],.7,ash);
    this.round(-1,3,3,3.2,3.6,5,wood,7,-3);
    this.cart(19,11,true);
    for (let i=0; i<5; i++) this.crag(-22+i*3.6,14+3*sin(i*3),-1,3.6,4+i%2*2,i%2 ? '#9a7048' : flint);
  }

  lodge() {
    this.tree(-22,-10,31);
    this.tree(21,-12,26);
    this.hut(-3,-6,23,14,10,.05,'#5d4a35');
    for (const [x,hide] of [[-15,'#a97f55'],[4,'#7b5a3d'],[15,'#b99b72']]) {
      for (const k of [-1,1]) this.beam([x+k*5,-1,14],[x+k*4,13,13],1.3,bark,-3);
      this.beam([x-5,12.5,13],[x+5,12.5,13],1.2,drift,-3);
      this.panel([[x-3.4,2,14],[x+3,3,14],[x+3.4,11.4,13.6],[x-3.4,11.4,13.6]],hide);
    }
    for (const k of [-1,1]) this.beam([-3,18,5],[-3+k*6,24,6],1.1,ivory);
  }

  market() {
    this.block(0,3,-2,52,34,2.8,'#79685a',.05);
    for (const [x,z,awning] of [[-16,-7,'#8c3a2f'],[5,-9,'#b08b45'],[-7,11,'#3f6263'],[16,9,'#8c3a2f']]) {
      this.block(x,z+3,1,12,4,4.5,wood,0,-3);
      for (const k of [-1,1]) {
        this.beam([x+k*6,0,z+5],[x+k*6,11,z+5],1.1,bark,-3);
        this.beam([x+k*6,0,z-4],[x+k*6,16,z-4],1.1,bark,-3);
      }
      this.loft([[x-7.5,10.5,z+7],[x+7.5,10.5,z+7],[x+7.5,16,z-5],[x-7.5,16,z-5]],
        [[x-7.5,11.4,z+7],[x+7.5,11.4,z+7],[x+7.5,17,z-5],[x-7.5,17,z-5]],awning);
      for (let i=0; i<3; i++) this.round(x-4+i*4,z+3,5.5,1.5,1,1.7,['#c69a46','#87423a','#7d8a4c'][i],6);
    }
    this.cart(26,-3,false);
  }

  palisade() {
    for (let i=0; i<34; i++) {
      const a = .3+(tau-.6)*i/33, x = 29*sin(a), z = 23*cos(a);
      this.round(x,z,-3,2.3,2,17+1.5*cos(i*4),i%3 ? wood : bark,5,-3);
      this.round(x,z,14+1.5*cos(i*4),2,0,4,drift,5);
    }
    for (const k of [-1,1]) {
      const x = k*12;
      for (const s of [-3.5,3.5]) for (const t of [-3.5,3.5]) this.beam([x+s,-2,21+t],[x+s,25,21+t],1.6,bark,-3);
      this.block(x,21,16,10,10,1.6,drift,0,-3);
      this.block(x,21,25,12,12,6,'#5a4a37',0,-3,.15);
      this.light(x,20,21,9,ember);
    }
    this.hut(-7,-6,13,10,8,.2,'#5d4a35');
    this.hut(12,-5,9,8,6,-.3,'#5d4a35');
  }

  yard() {
    this.block(0,5,-2,50,31,2.6,'#8b7454');
    this.hut(-13,-15,22,10,9,0,'#6d3b2f');
    for (const x of [-15,-3,9]) {
      this.beam([x,0,9],[x,12,9],1.8,bark,-3);
      this.beam([x-5,8.5,9],[x+5,8.5,9],1.5,drift,-3);
      this.round(x,9,11,2.2,1.9,3.4,'#b6a071',7);
    }
    this.block(20,-6,2,2,15,9,wood,0,-3);
    for (let i=0; i<5; i++) this.beam([21,1,-12+i*3],[19,18,-12+i*3],.8,i%2 ? chalk : drift);
    this.beam([23,-1,15],[23,31,15],1.6,bark,-3);
    this.panel([[23,19,15],[35,21,15],[34,29,15],[23,30,15]],'#8c3a2f');
  }

  rite() {
    for (let i=0; i<3; i++) this.round(0,0,i*2-1,22-i*4,21-i*4,2,i%2 ? chalk : flint,10,-1);
    for (let i=0; i<7; i++) {
      const a = i*tau/7+.2, x = 23*sin(a), z = 18*cos(a);
      this.beam([x,-2,z],[x*.93,13+4*sin(i*3),z*.93],4.6,i%2 ? flint : shale);
    }
    this.block(0,0,5,9,7,6,chalk,.2,-1,.9);
    this.crystal(0,0,11,4,14,this.magic);
    this.light(0,16,3,34,this.magic);
  }

  ashes(look) {
    if (['camp','warcamp','hideout','cove','shire','eyrie','grove','mire','reef'].includes(look)) {
      for (let i=0; i<10; i++) {
        const a = i*2.4, x = 19*sin(a), z = 15*cos(a);
        this.beam([x,-3,z],[x+6*sin(i),4+i%4*3,z-3],3,ash,-3);
        this.beam([x,1,z],[x-15*sin(a+.5),3,z-12*cos(a+.5)],2.8,bark,-3);
      }
    } else if (['crypt','temple','delve','portal'].includes(look)) {
      for (const k of [-1,1]) {
        this.block(k*15,0,-2,9,14,12+4*k,iron,0,-1,.8);
        this.beam([k*11,4,5],[k*3,3,-8],7,shale,-1);
      }
    }
    for (let i=0; i<10; i++) this.crag(17*sin(i*2.4),12*cos(i*2.4),-3,6+i%5,7+i%3*3,i%3 ? ash : '#534b44',3);
  }
}

const builders = {
  den: h => h.cave('den'), lair: h => h.cave('lair'), web: h => h.cave('web'),
  nest: h => h.nest(), camp: h => h.camp(false), warcamp: h => h.camp(true),
  hideout: h => h.hideout(), delve: h => h.delve(), crypt: h => h.crypt(),
  portal: h => h.portal(), rift: h => h.rift(), eyrie: h => h.eyrie(),
  cove: h => h.wreck(false), reef: h => h.wreck(true), mire: h => h.mire(),
  shire: h => h.shire(), grove: h => h.grove(), temple: h => h.temple(),
};
const works = {
  farm: h => h.farm(), pit: h => h.pit(), lodge: h => h.lodge(), market: h => h.market(),
  palisade: h => h.palisade(), yard: h => h.yard(), rite: h => h.rite(),
};

export const HOME_LOOKS = Object.keys(builders);

export function mapHomes(state) {
  const tiles = (state.map || state).provinces;
  const homes = (state.wilds?.lairs || []).filter(({id,look}) =>
    tiles[id] && !tiles[id].poi && !tiles[id].building && Object.hasOwn(builders,look));
  for (const t of tiles) {
    if (!t.building || t.poi || !Object.hasOwn(works,t.building)) continue;
    const color = t.building === 'rite' && MAGIC_PATHS[getWork('rite',state.nations?.[t.ownerId]?.factionId)?.path]?.color;
    homes.push({id:t.id, look:t.building, work:true, color});
  }
  return homes;
}

export function buildHomes(map, lairs = [], elevation) {
  const mesh = {vertices:[], indices:[], particles:[], sites:new Map()};
  for (const {id,look,cleared,work,color} of lairs) {
    const tile = map.provinces[id];
    const build = (work ? works : builders)[look];
    if (!tile || tile.poi || !build) continue;
    const x = tile.x, y = tile.y - map.tileSize*.075;
    const scale = map.tileSize / 119 * (cleared ? .65 : 1);
    let ground = elevation(x,y);
    if (look !== 'reef') {
      for (const [dx,dz] of [[-19,0],[19,0],[0,-14],[0,16]]) {
        ground = Math.max(ground,elevation(x+dx*scale,y+dz*scale));
      }
      ground += .9*scale;
    }
    const h = new Home(mesh,{id,x,y},null,ground,scale);
    h.angle = .17*sin(id*13+8);
    h.ruined = cleared;
    if (color) h.magic = color;
    const start = mesh.indices.length;
    if (look !== 'reef') h.groundPatch(look,elevation);
    if (cleared) h.ashes(look);
    else build(h);
    mesh.sites.set(id,{tile,x,y,start,count:mesh.indices.length-start,height:h.height,radius:h.radius});
  }
  return mesh;
}
