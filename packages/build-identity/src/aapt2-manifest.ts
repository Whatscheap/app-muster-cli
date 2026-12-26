import { fail } from './errors.ts'
import { ProtoReader, WIRE } from './protobuf.ts'

/**
 * An AAB's `base/manifest/AndroidManifest.xml` is aapt2's `XmlNode` message (frameworks/base/tools/aapt2/Resources.proto),
 * not Android's binary XML. Field numbers from that file:
 *   XmlNode      { element = 1 (XmlElement), text = 2, source = 3 }
 *   XmlElement   { namespace_declaration = 1, namespace_uri = 2, name = 3, attribute = 4, child = 5 }
 *   XmlAttribute { namespace_uri = 1, name = 2, value = 3, source = 4, resource_id = 5, compiled_item = 6 }
 *   Item         { ref = 1, str = 2, raw_str = 3, ..., prim = 7 }     String / RawString { value = 1 }
 *   Primitive    { ..., int_decimal_value = 6 (int32), int_hexadecimal_value = 7 (uint32), boolean_value = 8, ... }
 */
const ANDROID_NS = 'http://schemas.android.com/apk/res/android'
const VERSION_CODE_ID = 0x0101021b
const VERSION_NAME_ID = 0x0101021c
const NAME_ID = 0x01010003
const MIN_SDK_ID = 0x0101020c
const TARGET_SDK_ID = 0x01010270
const REQUIRED_ID = 0x0101028e

export interface ManifestValues {
  package?: string
  versionCode?: string
  versionName?: string
}

interface Attribute {
  namespace: string
  name: string
  value?: string
  resourceId?: number
  /** The compiled value: a string, or an integer as decimal text. */
  compiled?: string
}

function bad(why: string): never {
  return fail('manifest-invalid', `The manifest ${why}.`)
}

/** Primitive: only the integers (versionCode) and booleans (a feature's `required`) matter. */
function primitive(reader: ProtoReader): string | undefined {
  let value: string | undefined
  while (!reader.done()) {
    const { field, wire } = reader.tag()
    if (field === 6 && wire === WIRE.varint) value = String(BigInt.asIntN(32, reader.varintBig()))
    else if (field === 7 && wire === WIRE.varint) value = String(BigInt.asUintN(32, reader.varintBig()))
    else if (field === 8 && wire === WIRE.varint) value = String(reader.varintBig() !== 0n)
    else reader.skip(wire)
  }
  return value
}

/** String and RawString: { value = 1 }. */
function stringValue(reader: ProtoReader): string | undefined {
  let value: string | undefined
  while (!reader.done()) {
    const { field, wire } = reader.tag()
    if (field === 1 && wire === WIRE.bytes) value = reader.string()
    else reader.skip(wire)
  }
  return value
}

/** A compiled value; a reference to a resource fails the identity read (`strict`), and is no value otherwise. */
function item(reader: ProtoReader, strict: boolean): string | undefined {
  let value: string | undefined
  while (!reader.done()) {
    const { field, wire } = reader.tag()
    if ((field === 2 || field === 3) && wire === WIRE.bytes) value = stringValue(reader.message())
    else if (field === 7 && wire === WIRE.bytes) value = primitive(reader.message())
    else if (field === 1 && wire === WIRE.bytes && strict) bad('gives a value as a reference to a resource, which the bundle has to resolve')
    else reader.skip(wire)
  }
  return value
}

function attribute(reader: ProtoReader, strict = true): Attribute {
  const found: Attribute = { namespace: '', name: '' }
  while (!reader.done()) {
    const { field, wire } = reader.tag()
    if (field === 1 && wire === WIRE.bytes) found.namespace = reader.string()
    else if (field === 2 && wire === WIRE.bytes) found.name = reader.string()
    else if (field === 3 && wire === WIRE.bytes) found.value = reader.string()
    else if (field === 5 && wire === WIRE.varint) found.resourceId = reader.varint()
    else if (field === 6 && wire === WIRE.bytes) found.compiled = item(reader.message(), strict)
    else reader.skip(wire)
  }
  return found
}

interface Element {
  name: string
  attributes: Attribute[]
  /** Its child elements, one level down (read only when asked for). */
  children: Element[]
}

/** An element's name and attributes, and its child elements `depth` levels down (none: they're skipped unread). */
function element(reader: ProtoReader, depth = 0, strict = true): Element {
  const found: Element = { name: '', attributes: [], children: [] }
  while (!reader.done()) {
    const { field, wire } = reader.tag()
    if (field === 3 && wire === WIRE.bytes) found.name = reader.string()
    else if (field === 4 && wire === WIRE.bytes) found.attributes.push(attribute(reader.message(), strict))
    else if (field === 5 && wire === WIRE.bytes && depth > 0) {
      // A child XmlNode: an element (1) or text (2) between elements.
      const node = reader.message()
      while (!node.done()) {
        const tag = node.tag()
        if (tag.field === 1 && tag.wire === WIRE.bytes) found.children.push(element(node.message(), depth - 1, strict))
        else node.skip(tag.wire)
      }
    } else reader.skip(wire)
  }
  return found
}

/** The root element of an `XmlNode`, with its children `depth` levels down. */
function rootOf(bytes: Uint8Array, depth: number, strict: boolean): Element | undefined {
  const node = new ProtoReader(bytes, 'manifest-invalid')
  let root: Element | undefined
  while (!node.done()) {
    const { field, wire } = node.tag()
    if (field === 1 && wire === WIRE.bytes) root = element(node.message(), depth, strict)
    else node.skip(wire)
  }
  return root
}

const isAndroid = (attribute: Attribute, name: string, id: number) =>
  attribute.resourceId === id || (attribute.namespace === ANDROID_NS && attribute.name === name)

/** The version code as decimal text, from the compiled integer or the attribute's text ("290" or "0x122"). */
function versionCode(attribute: Attribute): string {
  const text = (attribute.compiled ?? attribute.value ?? '').trim()
  if (/^\d+$/.test(text)) return String(BigInt(text))
  if (/^0x[0-9a-f]+$/i.test(text)) return String(BigInt(text))
  return bad(`gives versionCode as "${text.slice(0, 40)}", not a whole number`)
}

/** The package, versionCode and versionName on the root `<manifest>` element. */
export function readManifest(bytes: Uint8Array): ManifestValues {
  const root = rootOf(bytes, 0, true)
  if (!root) bad('has no root element')
  if (root!.name !== 'manifest') bad(`starts with <${root!.name}>, not <manifest>`)
  const values: ManifestValues = {}
  for (const attr of root!.attributes) {
    if (attr.namespace === '' && attr.name === 'package') values.package = attr.value ?? attr.compiled
    else if (isAndroid(attr, 'versionCode', VERSION_CODE_ID)) values.versionCode = versionCode(attr)
    else if (isAndroid(attr, 'versionName', VERSION_NAME_ID)) values.versionName = attr.compiled ?? attr.value
  }
  return values
}

/** What the manifest says about the policy calendar's requirements. */
export interface ManifestFacts {
  minSdk?: number
  targetSdk?: number
  /** `<uses-permission>` and `<uses-permission-sdk-23>` names, in the manifest's order. */
  permissions: string[]
  /** The features a device has to have, for the app to be offered to it. */
  features: string[]
  /** It needs a device that is no phone or tablet: a watch, a car, a TV or a headset. */
  notPhone?: true
}

/**
 * The features an app for another kind of device needs (https://developer.android.com/training/wearables/packaging,
 * /training/cars/platforms/automotive-os, /training/tv/get-started/hardware, /develop/xr/jetpack-xr-sdk). One that goes
 * without (`required="false"`) is a phone app too.
 */
const OTHER_DEVICES = ['android.hardware.type.watch', 'android.hardware.type.automotive', 'android.software.leanback', 'android.hardware.type.television', 'android.software.xr.api.spatial', 'android.software.xr.immersive']

/** An API level: the compiled integer, or the text when it's a number (a preview's codename is none). */
function apiLevel(attribute: Attribute | undefined): number | undefined {
  const text = (attribute?.compiled ?? attribute?.value ?? '').trim()
  return /^\d{1,3}$/.test(text) ? Number(text) : undefined
}

/**
 * The API levels of `<uses-sdk>` (no targetSdkVersion means minSdkVersion, as Android reads it; one we can't read says
 * nothing), the permissions the app asks for and the devices it needs, from the root's children. A reference to a
 * resource there is no value, not a broken manifest.
 */
export function readManifestFacts(bytes: Uint8Array): ManifestFacts {
  const root = rootOf(bytes, 1, false)
  if (!root || root.name !== 'manifest') bad('has no <manifest> root element')
  const facts: ManifestFacts = { permissions: [], features: [] }
  for (const child of root!.children) {
    const attr = (name: string, id: number) => child.attributes.find((a) => isAndroid(a, name, id))
    if (child.name === 'uses-sdk') {
      const min = apiLevel(attr('minSdkVersion', MIN_SDK_ID))
      const targets = attr('targetSdkVersion', TARGET_SDK_ID)
      const target = targets ? apiLevel(targets) : min
      if (min !== undefined) facts.minSdk = min
      if (target !== undefined) facts.targetSdk = target
    } else if (child.name === 'uses-permission' || child.name === 'uses-permission-sdk-23') {
      const name = attr('name', NAME_ID)
      const value = (name?.value ?? name?.compiled)?.trim()
      if (value && !facts.permissions.includes(value)) facts.permissions.push(value)
    } else if (child.name === 'uses-feature') {
      const [name, required] = [attr('name', NAME_ID), attr('required', REQUIRED_ID)]
      const feature = (name?.value ?? name?.compiled ?? '').trim()
      if (!feature || (required?.value || required?.compiled) === 'false') continue
      if (!facts.features.includes(feature)) facts.features.push(feature)
      if (OTHER_DEVICES.includes(feature)) facts.notPhone = true
    }
  }
  return facts
}
