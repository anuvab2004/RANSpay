import React, { useEffect, useState } from "react";
import { BrowserRouter, Route, Routes } from "react-router-dom";
import { WalletProvider } from "./hooks/useWallet";
import { Layout } from "./components/Layout";
import { DashboardPage } from "./pages/DashboardPage";
import { SendPaymentPage } from "./pages/SendPaymentPage";
import { ReceivePaymentPage } from "./pages/ReceivePaymentPage";
import { EscrowPage } from "./pages/EscrowPage";
import { OfflinePaymentPage } from "./pages/OfflinePaymentPage";
import { TransactionHistoryPage } from "./pages/TransactionHistoryPage";
import { GasAnalyticsPage } from "./pages/GasAnalyticsPage";
import { ResearchAnalyticsPage } from "./pages/ResearchAnalyticsPage";

export const App: React.FC = () => {
  const [isOnline, setIsOnline] = useState<boolean>(
    typeof navigator !== "undefined" ? navigator.onLine : true
  );

  useEffect(() => {
    const goOnline = () => setIsOnline(true);
    const goOffline = () => setIsOnline(false);
    window.addEventListener("online", goOnline);
    window.addEventListener("offline", goOffline);
    return () => {
      window.removeEventListener("online", goOnline);
      window.removeEventListener("offline", goOffline);
    };
  }, []);

  return (
    <WalletProvider>
      <BrowserRouter>
        <Layout isOnline={isOnline}>
          <Routes>
            <Route path="/" element={<DashboardPage />} />
            <Route path="/send" element={<SendPaymentPage />} />
            <Route path="/receive" element={<ReceivePaymentPage />} />
            <Route path="/escrow" element={<EscrowPage />} />
            <Route path="/offline" element={<OfflinePaymentPage />} />
            <Route path="/gas" element={<GasAnalyticsPage />} />
            <Route path="/history" element={<TransactionHistoryPage />} />
            <Route path="/research" element={<ResearchAnalyticsPage />} />
          </Routes>
        </Layout>
      </BrowserRouter>
    </WalletProvider>
  );
};

export default App;
