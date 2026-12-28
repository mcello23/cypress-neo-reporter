describe('failing', () => {
  it('expects the wrong total', () => {
    cy.step('Open the cart', 'VISIT');
    cy.visit('cypress/fixtures/cart.html');
    cy.get('[data-test=card-pin]').type('PIN-4711');
    cy.step('Expect the discounted total', 'CHECK');
    cy.get('[data-test=cart-total]', { timeout: 500 }).should('contain', '€90.00');
  });
});
