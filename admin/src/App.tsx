import { BrowserRouter, Navigate, Route, Routes } from 'react-router-dom'
import { MlaAuthProvider } from './auth/MlaAuthProvider'
import { RequireMlaAdmin } from './auth/RequireMlaAdmin'
import { LoginPage } from './auth/LoginPage'
import { AdminLayout } from './layout/AdminLayout'
import { HomePage } from './pages/HomePage'
import { ControlsCataloguePage } from './pages/ControlsCataloguePage'
import { FrameworksCataloguePage } from './pages/FrameworksCataloguePage'
import { RequirementsPage } from './pages/RequirementsPage'
import { SourceChangesPage } from './pages/SourceChangesPage'
import { MappingsPage } from './pages/MappingsPage'
import { PoliciesCataloguePage } from './pages/PoliciesCataloguePage'
import { DiagnosticScoringPage } from './pages/DiagnosticScoringPage'
import { DiagnosticRegsPage } from './pages/DiagnosticRegsPage'
import { AssessmentQuestionsPage } from './pages/AssessmentQuestionsPage'
import { DiagnosticQuestionsPage } from './pages/DiagnosticQuestionsPage'
import { MethodologyVersionsPage } from './pages/MethodologyVersionsPage'
import { CoverageMapPage } from './pages/CoverageMapPage'
import { ApplicabilityPage } from './pages/ApplicabilityPage'
import { ClientRequestsPage } from './pages/ClientRequestsPage'
import { EvidenceReviewPage } from './pages/EvidenceReviewPage'
import { OrganisationsPage } from './pages/OrganisationsPage'
import { OrganisationDetailPage } from './pages/OrganisationDetailPage'
import { AdminAuditPage } from './pages/AdminAuditPage'
import { StaffPage } from './pages/StaffPage'

export default function App() {
  return (
    <MlaAuthProvider>
      <BrowserRouter>
        <Routes>
          <Route path="/login" element={<LoginPage />} />
          <Route
            path="/"
            element={
              <RequireMlaAdmin>
                <AdminLayout />
              </RequireMlaAdmin>
            }
          >
            <Route index element={<HomePage />} />
            <Route path="controls" element={<ControlsCataloguePage />} />
            <Route path="requirements" element={<RequirementsPage />} />
            <Route path="source-changes" element={<SourceChangesPage />} />
            <Route path="coverage" element={<CoverageMapPage />} />
            <Route path="applicability" element={<ApplicabilityPage />} />
            <Route path="frameworks" element={<FrameworksCataloguePage />} />
            <Route path="mappings" element={<MappingsPage />} />
            <Route path="policies" element={<PoliciesCataloguePage />} />
            <Route path="methodology-versions" element={<MethodologyVersionsPage />} />
            <Route path="diagnostic-scoring" element={<DiagnosticScoringPage />} />
            <Route path="diagnostic-regs" element={<DiagnosticRegsPage />} />
            <Route path="diagnostic-questions" element={<DiagnosticQuestionsPage />} />
            <Route path="assessment-questions" element={<AssessmentQuestionsPage />} />
            <Route path="organisations" element={<OrganisationsPage />} />
            <Route path="organisations/:orgId" element={<OrganisationDetailPage />} />
            <Route path="requests" element={<ClientRequestsPage />} />
            <Route path="evidence" element={<EvidenceReviewPage />} />
            <Route path="admin-audit" element={<AdminAuditPage />} />
            <Route path="staff" element={<StaffPage />} />
            <Route path="*" element={<Navigate to="/" replace />} />
          </Route>
        </Routes>
      </BrowserRouter>
    </MlaAuthProvider>
  )
}
