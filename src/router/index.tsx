import { Routes, Route } from 'react-router-dom';
import routes from './routeList';
import Login from '../modules/auth/containers/Login';
import ActivateTerminal from '../modules/auth/containers/ActivateTerminal';
import Layout from '@/modules/layout';
import PrivateRoute from '../modules/auth/components/PrivateRoute';
import NotFound from '../modules/layout/404';
import Billing from '@/modules/billing/containers';
import InventoryAuditPage from '@/modules/billing/containers/InventoryAuditPage';
import InvoiceList from '@/modules/billing/containers/invoiceList';
import Invoice from '@/modules/billing/containers/invoice';
import CreditPayments from '@/modules/billing/containers/CreditPayments';
import CashControlContainer from '@/modules/billing/containers/CashControlContainer';
import ReleasesPage from '@/modules/releases/containers/ReleasesPage';

export const Router = () => {
  return (
    <Routes>
      {/* Home redirects to Billing in the seller application */}
      <Route
        path={routes.Home.path}
        element={
          <PrivateRoute>
            <Layout>
              <Billing />
            </Layout>
          </PrivateRoute>
        }
      />

      <Route path={routes.Login.path} element={<Login />} />
      <Route path={routes.Activate.path} element={<ActivateTerminal />} />

      <Route
        path={routes.Venta.path}
        element={
          <PrivateRoute>
            <Layout>
              <Billing />
            </Layout>
          </PrivateRoute>
        }
      />

      <Route
        path={routes.InvoiceList.path}
        element={
          <PrivateRoute>
            <Layout>
              <InvoiceList />
            </Layout>
          </PrivateRoute>
        }
      />

      <Route
        path={routes.Invoice.path}
        element={
          <PrivateRoute>
            <Layout>
              <Invoice />
            </Layout>
          </PrivateRoute>
        }
      />

      <Route
        path={routes.Credits.path}
        element={
          <PrivateRoute>
            <Layout>
              <CreditPayments />
            </Layout>
          </PrivateRoute>
        }
      />

      <Route
        path={routes.CashControl.path}
        element={
          <PrivateRoute>
            <Layout>
              <CashControlContainer />
            </Layout>
          </PrivateRoute>
        }
      />

      <Route
        path={routes.Releases.path}
        element={
          <PrivateRoute>
            <Layout>
              <ReleasesPage />
            </Layout>
          </PrivateRoute>
        }
      />

      <Route path="/realizar-inventario" element={<PrivateRoute><Layout><InventoryAuditPage /></Layout></PrivateRoute>} />
      <Route
        path="*"
        element={
          <PrivateRoute>
            <Layout>
              <NotFound />
            </Layout>
          </PrivateRoute>
        }
      />
    </Routes>
  );
};
