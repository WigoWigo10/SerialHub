import { lookupUsbDevice, type UsbIdCatalog } from './usbIds';

// Wire values are shared by core, Tauri enumeration and CLI JSON.
export type SerialPortType = 'USB' | 'Bluetooth' | 'Native' | 'Unknown';
export interface SerialPortInfo {
  port_name: string;
  // Accept legacy/future labels for presentation without rewriting source data.
  port_type: SerialPortType | (string & {});
  vid: string;
  pid: string;
  manufacturer: string;
  product: string;
}

export function serialPortLabel(type: string, t: (key: any) => string): string {
  switch (type) {
    case 'USB': return 'USB';
    case 'Bluetooth': return 'Bluetooth';
    case 'Native': return t('serial_native');
    case 'Unknown': return t('serial_unknown');
    case 'Virtual': return t('serial_virtual_legacy');
    default: return `${t('serial_unknown')} (${type})`;
  }
}

function startsWithName(value: string, name: string): boolean {
  const lowerValue = value.toLowerCase();
  const lowerName = name.toLowerCase();
  return lowerValue === lowerName || lowerValue.startsWith(`${lowerName} `);
}

export function serialPortPresentation(port: SerialPortInfo, t: (key: any) => string, catalog?: UsbIdCatalog) {
  const label = serialPortLabel(port.port_type, t);
  const details: { label?: string; text: string }[] = [];
  if (port.product) details.push({ label: t('product'), text: port.product });
  if (port.manufacturer) details.push({ label: t('manufacturer'), text: port.manufacturer });
  if (port.vid) details.push({ label: 'VID', text: port.vid });
  if (port.pid) details.push({ label: 'PID', text: port.pid });

  const present = (description: string) => ({
    label,
    description,
    tooltip: [label, ...details.map(row => row.label ? `${row.label}: ${row.text}` : row.text)].join('\n'),
    tooltipDetails: details,
  });

  if (port.port_type !== 'USB') {
    return present(port.product ? `${label} — ${port.product}` : label);
  }

  const names = lookupUsbDevice(port.vid, port.pid, catalog);
  const reportedVendor = port.manufacturer.trim();
  const vendor = names.vendor === 'WCH' && /^(wch\.cn|qinheng electronics)$/i.test(reportedVendor)
    ? names.vendor
    : reportedVendor || names.vendor;
  const suffix = ` (${port.port_name})`;
  const reportedProduct = port.product.trim();
  const productName = reportedProduct.toLowerCase().endsWith(suffix.toLowerCase())
    ? reportedProduct.slice(0, -suffix.length)
    : reportedProduct;
  const genericProduct = /^(usb serial device|dispositivo de s[ée]rie usb|dispositivo serial usb|dispositivo serie usb|usb cdc serial port)$/i.test(productName);
  const windowsBridgeLabel = names.vendor === 'WCH' && names.product
    && productName.toLowerCase() === `usb-enhanced-serial ${names.product.toLowerCase()}`;
  const product = !productName || genericProduct || windowsBridgeLabel
    ? names.product ?? ''
    : productName;
  const productIncludesVendor = vendor && (startsWithName(product, vendor)
    || (names.vendor && startsWithName(vendor, names.vendor) && startsWithName(product, names.vendor)));
  const identity = [productIncludesVendor ? undefined : vendor, product].filter(Boolean).join(' ');
  const unknownVendor = t('serial_usb_manufacturer_unknown');

  if (names.vendor && names.vendor !== reportedVendor) details.push({ label: t('serial_usb_catalog_vendor'), text: names.vendor });
  if (!vendor) details.push({ text: unknownVendor });
  if (names.product && names.product !== reportedProduct) details.push({ label: t('serial_usb_catalog_product'), text: names.product });
  return present(`${label} · ${identity || unknownVendor}`);
}

/** Ponta de um par com0com informada pelo backend a partir do ID do dispositivo. */
export interface VirtualPortEnd { port_name: string; pair: number; end: 'A' | 'B' }
export interface VirtualPortEntry { port: SerialPortInfo; pair: number; end: 'A' | 'B'; peer?: string }

/**
 * Separa as portas com evidência de par virtual (ID do dispositivo) das demais.
 * Tipo desconhecido sem essa evidência continua em "outros"; a porta original não é alterada.
 */
export function splitVirtualPorts(ports: readonly SerialPortInfo[], ends: readonly VirtualPortEnd[]) {
  const key = (name: string) => name.toUpperCase();
  const byName = new Map(ends.map(item => [key(item.port_name), item]));
  const virtual: VirtualPortEntry[] = [];
  const others: SerialPortInfo[] = [];
  for (const port of ports) {
    const item = port.port_type === 'USB' ? undefined : byName.get(key(port.port_name));
    if (!item) { others.push(port); continue; }
    const peer = ends.find(other => other.pair === item.pair && other.end !== item.end)?.port_name;
    virtual.push({ port, pair: item.pair, end: item.end, peer });
  }
  virtual.sort((a, b) => a.pair - b.pair || a.end.localeCompare(b.end));
  return { virtual, others };
}
