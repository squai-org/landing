export interface BillingFieldsView {
  document: boolean;
  companyName: boolean;
}

export const billingFieldsView = (requested: boolean, documentType: string): BillingFieldsView => ({
  document: requested,
  companyName: requested && documentType === 'nit',
});
