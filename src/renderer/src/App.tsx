import { createHashRouter, Navigate, RouterProvider } from 'react-router'
import { Shell } from './components/Shell'
import { PcProvider } from './state/pc'
import { ExportPage } from './pages/ExportPage'
import { OrderEditPage } from './pages/OrderEditPage'
import { OrdersPage } from './pages/OrdersPage'
import { ProductsPage } from './pages/ProductsPage'
import { SerialisePage } from './pages/SerialisePage'
import { SettingsPage } from './pages/SettingsPage'

const router = createHashRouter([
  {
    path: '/',
    element: <Shell />,
    children: [
      { index: true, element: <Navigate to="/orders" replace /> },
      { path: 'orders', element: <OrdersPage /> },
      { path: 'orders/new', element: <OrderEditPage /> },
      { path: 'orders/:orderId', element: <OrderEditPage /> },
      { path: 'orders/:orderId/export', element: <ExportPage /> },
      { path: 'serialise', element: <SerialisePage /> },
      { path: 'serialise/:orderId', element: <SerialisePage /> },
      { path: 'products', element: <ProductsPage /> },
      { path: 'settings', element: <SettingsPage /> },
      { path: '*', element: <Navigate to="/orders" replace /> }
    ]
  }
])

export function App() {
  return (
    <PcProvider>
      <RouterProvider router={router} />
    </PcProvider>
  )
}
