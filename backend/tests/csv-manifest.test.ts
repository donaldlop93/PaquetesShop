import { describe, expect, it } from 'vitest';
import { ManifestCsvError, parseManifestCsv } from '../src/utils/csv-manifest.js';

describe('parseManifestCsv', () => {
  it('parses BOM, aliases, quoted commas, escaped quotes and multiline descriptions', () => {
    const csv = '\uFEFFguia_pj,wr,tracking_tienda,awb,cliente,whatsapp,modalidad,peso_lb,descripcion,modo_pago\r\n' +
      'PJ-AIR-00001,wr-100,TBA1,AWB-1,"Pérez, Ana",89140022,AIR,1.4500,"Caja ""frágil""\nsegunda línea",FREIGHT_COLLECT\r\n';
    const parsed = parseManifestCsv(csv);
    expect(parsed.headers).toContain('weightLb');
    expect(parsed.rows).toHaveLength(1);
    expect(parsed.rows[0].rowNumber).toBe(2);
    expect(parsed.rows[0].values).toMatchObject({
      trackingCode: 'PJ-AIR-00001',
      warehouseReceipt: 'wr-100',
      carrierTracking: 'TBA1',
      awbNumber: 'AWB-1',
      customerName: 'Pérez, Ana',
      customerPhone: '89140022',
      modality: 'AIR',
      weightLb: '1.4500',
      description: 'Caja "frágil"\nsegunda línea',
      paymentMode: 'FREIGHT_COLLECT',
    });
  });

  it('supports semicolon delimiter and package/label aliases', () => {
    const csv = 'wr;package_number;label_number;peso_lb;descripcion\n' +
      'WR-200;PKG-1;LBL-1;2,500;Caja consolidada\n';
    const parsed = parseManifestCsv(csv);
    expect(parsed.rows[0].values).toMatchObject({
      warehouseReceipt: 'WR-200',
      packageNumber: 'PKG-1',
      labelNumber: 'LBL-1',
      weightLb: '2,500',
    });
  });

  it('ignores the legacy iva column and unknown headers', () => {
    const csv = 'wr,peso_lb,iva_15,columna_rara\nWR-1,1.0,si,x\n';
    const parsed = parseManifestCsv(csv);
    expect(parsed.rows[0].values).not.toHaveProperty('applyTax');
    expect(parsed.rows[0].values).not.toHaveProperty('legacyApplyTax');
    expect(parsed.rows[0].values).toMatchObject({ warehouseReceipt: 'WR-1', weightLb: '1.0' });
  });

  it('rejects empty, header-only and missing required headers', () => {
    for (const csv of ['', '   ', 'wr,peso_lb\n']) {
      expect(() => parseManifestCsv(csv)).toThrowError(ManifestCsvError);
    }
    try {
      parseManifestCsv('cliente,whatsapp,modalidad\nAna,89140022,AIR\n');
      throw new Error('expected error');
    } catch (error) {
      expect(error).toBeInstanceOf(ManifestCsvError);
      expect((error as ManifestCsvError).code).toBe('CSV_INVALID');
    }
  });

  it('rejects more than 2000 data rows with CSV_TOO_MANY_ROWS', () => {
    const lines = ['wr,peso_lb'];
    for (let i = 0; i < 2001; i += 1) lines.push(`WR-${i},1.0`);
    try {
      parseManifestCsv(lines.join('\n'));
      throw new Error('expected error');
    } catch (error) {
      expect(error).toBeInstanceOf(ManifestCsvError);
      expect((error as ManifestCsvError).code).toBe('CSV_TOO_MANY_ROWS');
      expect((error as ManifestCsvError).status).toBe(422);
    }
  });
});
