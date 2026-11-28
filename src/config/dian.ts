export const dianIssuer = {
  name: 'SQUAI S.A.S.',
  nit: '902071792',
  dv: '0',
  taxLevelCode: 'R-99-PN',
  location: {
    cityCode: '17001',
    cityName: 'Manizales',
    departmentCode: '17',
    departmentName: 'Caldas',
    countryCode: 'CO',
    countryName: 'Colombia',
  },
};

export const invoicePolling = {
  attempts: 6,
  intervalMs: 2000,
};

export const invoicePaymentMeans: Record<string, string> = {
  CREDIT_CARD: '48',
  DEBIT_CARD: '49',
  PSE: '47',
};

export const DEFAULT_PAYMENT_MEANS = 'ZZZ';

export const invoiceRetry = {
  graceMinutes: 10,
  batch: 20,
  stuckAfterHours: 24,
};
