import { readFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import { getDMMF } from '@prisma/internals';
import { beforeAll, describe, expect, it } from 'vitest';

const schemaPath = fileURLToPath(new URL('../prisma/schema.prisma', import.meta.url));

let dmmf: Awaited<ReturnType<typeof getDMMF>>;
let schemaText: string;

beforeAll(async () => {
  schemaText = await readFile(schemaPath, 'utf8');
  dmmf = await getDMMF({ datamodel: schemaText });
});

function model(name: string) {
  const found = dmmf.datamodel.models.find((item) => item.name === name);
  if (!found) throw new Error(`Modelo ausente: ${name}`);
  return found;
}

function field(modelName: string, fieldName: string) {
  const found = model(modelName).fields.find((item) => item.name === fieldName);
  if (!found) throw new Error(`Campo ausente: ${modelName}.${fieldName}`);
  return found;
}

describe('schema Prisma — organización, paquetería, bodega y entregas', () => {
  const coreModels = [
    'Branch',
    'User',
    'UserBranch',
    'AuditLog',
    'SystemSetting',
    'Customer',
    'Tariff',
    'DiscountRule',
    'WarehouseReceipt',
    'Manifest',
    'Shipment',
    'ShipmentEvent',
    'ShipmentIncident',
    'DeliveryZone',
    'DeliveryReceipt',
    'DeliveryRun',
    'DeliveryStop',
    'DeliveryAddressChange',
    'GeneralErrand',
  ];

  it('define los 19 modelos del núcleo', () => {
    const names = dmmf.datamodel.models.map((item) => item.name);
    for (const name of coreModels) expect(names).toContain(name);
  });

  it('modela WarehouseReceipt 1:N Shipment sin unicidad en el recibo de bodega', () => {
    expect(field('WarehouseReceipt', 'shipments').isList).toBe(true);
    expect(field('Shipment', 'warehouseReceipt').isUnique).toBe(false);
    expect(field('Shipment', 'warehouseReceiptId').isUnique).toBe(false);
  });

  it('usa EN_PAIS_DESTINO y ANULADO en ShipmentStatus, sin EN_ADUANA', () => {
    const enumDef = dmmf.datamodel.enums.find((item) => item.name === 'ShipmentStatus');
    expect(enumDef).toBeDefined();
    const values = enumDef!.values.map((item) => item.name);
    expect(values).toEqual(
      expect.arrayContaining(['EN_PAIS_DESTINO', 'ANULADO', 'EN_BODEGA_JINOTEGA', 'ENTREGADO']),
    );
    expect(values).not.toContain('EN_ADUANA');
    expect(schemaText).not.toContain('EN_ADUANA');
  });

  it('usa Tariff.isTaxable como único flag de IVA', () => {
    expect(field('Tariff', 'isTaxable').type).toBe('Boolean');
    expect(schemaText).not.toContain('taxExempt');
    expect(schemaText).not.toContain('applyTax');
  });

  it('incluye sucursal principal, zonas de entrega y datos de peso/opt-in en Shipment', () => {
    expect(field('Branch', 'latitude')).toBeDefined();
    expect(field('Branch', 'longitude')).toBeDefined();
    expect(field('Branch', 'isMain')).toBeDefined();
    expect(field('DeliveryZone', 'branchId')).toBeDefined();
    expect(field('DeliveryZone', 'feeNio')).toBeDefined();
    expect(field('DeliveryStop', 'deliveryZoneId')).toBeDefined();
    expect(field('DeliveryStop', 'deliveryFeeNio')).toBeDefined();
    expect(field('Shipment', 'deliveryAttemptCount')).toBeDefined();
    expect(field('Shipment', 'whatsappOptIn')).toBeDefined();
    expect(field('Shipment', 'whatsappOptOutAt')).toBeDefined();
    expect(field('Shipment', 'verifiedWeightLb')).toBeDefined();
    expect(field('Shipment', 'declaredWeightLb')).toBeDefined();
  });

  it('usa UserBranch para acceso por sucursal y no usa tenantId', () => {
    expect(model('UserBranch').fields.map((item) => item.name)).toEqual(
      expect.arrayContaining(['userId', 'branchId']),
    );
    for (const item of dmmf.datamodel.models) {
      expect(item.fields.map((fieldDef) => fieldDef.name)).not.toContain('tenantId');
    }
  });
});
