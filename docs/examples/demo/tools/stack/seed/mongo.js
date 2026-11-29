/* global db */
const catalog = db.getSiblingDB('catalog')
if (catalog.products.countDocuments() === 0) {
  catalog.categories.insertMany([{ name: 'Books' }, { name: 'Games' }])
  catalog.products.insertMany([
    { name: 'Notes on the Analytical Engine', category: 'Books', price: 12 },
    { name: 'Turing machine kit', category: 'Games', price: 30 }
  ])
}

const orders = db.getSiblingDB('orders')
if (orders.orders.countDocuments() === 0) {
  orders.orders.insertMany([
    { product: 'Turing machine kit', quantity: 2 },
    { product: 'Notes on the Analytical Engine', quantity: 1 }
  ])
}
