import * as THREE from 'three/webgpu';
import initJolt from 'jolt-physics/wasm-compat';

// Jolt Physics (single-threaded WASM, so the site needs no cross-origin isolation headers).
// There's no gravity in the dome: things float. The arms' link capsules and the boxes are
// kinematic bodies that follow the animation; the debris is dynamic, so the arms shove it about.

export const Jolt = await initJolt();

const NON_MOVING = 0, MOVING = 1, LAYERS = 2;
const settings = new Jolt.JoltSettings();
const pairs = new Jolt.ObjectLayerPairFilterTable(LAYERS);
pairs.EnableCollision(NON_MOVING, MOVING);
pairs.EnableCollision(MOVING, MOVING);
const bp = new Jolt.BroadPhaseLayerInterfaceTable(LAYERS, 2);
bp.MapObjectToBroadPhaseLayer(NON_MOVING, new Jolt.BroadPhaseLayer(0));
bp.MapObjectToBroadPhaseLayer(MOVING, new Jolt.BroadPhaseLayer(1));
settings.mObjectLayerPairFilter = pairs;
settings.mBroadPhaseLayerInterface = bp;
settings.mObjectVsBroadPhaseLayerFilter = new Jolt.ObjectVsBroadPhaseLayerFilterTable(bp, 2, pairs, LAYERS);
export const jolt = new Jolt.JoltInterface(settings);
Jolt.destroy(settings);
export const system = jolt.GetPhysicsSystem();
export const bodies = system.GetBodyInterface();
system.SetGravity(new Jolt.Vec3(0, 0, 0));

// Scratch values, so the per-frame calls don't allocate on the WASM heap.
const _r = new Jolt.RVec3(0, 0, 0), _q = new Jolt.Quat(0, 0, 0, 1), _v = new Jolt.Vec3(0, 0, 0);
export const rvec = (v: THREE.Vector3) => (_r.Set(v.x, v.y, v.z), _r);
export const quat = (q: THREE.Quaternion) => (_q.Set(q.x, q.y, q.z, q.w), _q);
export const vec = (v: THREE.Vector3) => (_v.Set(v.x, v.y, v.z), _v);

export type Body = InstanceType<typeof Jolt.Body>;

export function addBody(shape: InstanceType<typeof Jolt.Shape>, pos: THREE.Vector3, rot: THREE.Quaternion, kind: 'kinematic' | 'dynamic',
  opts: { mass?: number; damping?: number; switchable?: boolean } = {}) {
  const cs = new Jolt.BodyCreationSettings(shape, new Jolt.RVec3(pos.x, pos.y, pos.z), new Jolt.Quat(rot.x, rot.y, rot.z, rot.w),
    kind === 'kinematic' ? Jolt.EMotionType_Kinematic : Jolt.EMotionType_Dynamic, MOVING);
  cs.mGravityFactor = 0;
  cs.mAllowSleeping = false; // the swarm drifts slowly enough that Jolt would put it to sleep
  cs.mLinearDamping = opts.damping ?? 0.02;
  cs.mAngularDamping = opts.damping ?? 0.02;
  if (kind === 'dynamic') cs.mMaxAngularVelocity = 2.5; // rad/s: nothing whirls, however hard it's hit
  cs.mRestitution = 0.3;
  cs.mFriction = 0.6;
  cs.mAllowDynamicOrKinematic = opts.switchable ?? false;
  if (opts.mass) {
    cs.mOverrideMassProperties = Jolt.EOverrideMassProperties_CalculateInertia;
    cs.mMassPropertiesOverride.mMass = opts.mass;
  }
  const body = bodies.CreateBody(cs);
  Jolt.destroy(cs);
  bodies.AddBody(body.GetID(), Jolt.EActivation_Activate);
  return body;
}

export const capsule = (halfHeight: number, r: number) => new Jolt.CapsuleShape(Math.max(1e-3, halfHeight), r);
export const box = (half: THREE.Vector3) => new Jolt.BoxShape(new Jolt.Vec3(half.x, half.y, half.z), Math.min(0.01, 0.5 * Math.min(half.x, half.y, half.z)));
export const sphere = (r: number) => new Jolt.SphereShape(r);
// A rigid compound of boxes in the body's frame.
export function boxes(parts: { half: THREE.Vector3; at: THREE.Vector3 }[]) {
  const s = new Jolt.StaticCompoundShapeSettings();
  for (const p of parts) s.AddShape(new Jolt.Vec3(p.at.x, p.at.y, p.at.z), new Jolt.Quat(0, 0, 0, 1),
    new Jolt.BoxShapeSettings(new Jolt.Vec3(p.half.x, p.half.y, p.half.z), Math.min(0.005, 0.5 * Math.min(p.half.x, p.half.y, p.half.z))), 0);
  const shape = s.Create().Get();
  Jolt.destroy(s);
  return shape;
}

// Steer a kinematic body to a pose by the end of this step.
export function moveTo(body: Body, pos: THREE.Vector3, rot: THREE.Quaternion, dt: number) {
  bodies.MoveKinematic(body.GetID(), rvec(pos), quat(rot), dt);
}

export function readPose(body: Body, obj: THREE.Object3D) {
  const p = body.GetPosition(), q = body.GetRotation();
  obj.position.set(p.GetX(), p.GetY(), p.GetZ());
  obj.quaternion.set(q.GetX(), q.GetY(), q.GetZ(), q.GetW());
}

export function step(dt: number) {
  jolt.Step(dt, dt > 1 / 55 ? 2 : 1);
}
