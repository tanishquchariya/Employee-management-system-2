import { createSlice, PayloadAction } from '@reduxjs/toolkit';
import type { RootState } from '../index';

export interface EmployeeFilters {
  search: string;
  department: string;
  role: string;
  status: string;
}

export interface AuditLogFilters {
  search: string;
  category: string;
  severity: string;
  dateRange: string;
}

export interface LeaveFilters {
  search: string;
  status: string;
  department: string;
  type: string;
}

export interface PayrollFilters {
  search: string;
  month: string;
  status: string;
  department: string;
}

export interface FiltersState {
  employee: EmployeeFilters;
  auditLog: AuditLogFilters;
  leave: LeaveFilters;
  payroll: PayrollFilters;
}

const defaultEmployeeFilters: EmployeeFilters = {
  search: '',
  department: 'all',
  role: 'all',
  status: 'all',
};

const defaultAuditLogFilters: AuditLogFilters = {
  search: '',
  category: 'all',
  severity: 'all',
  dateRange: 'all',
};

const defaultLeaveFilters: LeaveFilters = {
  search: '',
  status: 'all',
  department: 'all',
  type: 'all',
};

const defaultPayrollFilters: PayrollFilters = {
  search: '',
  month: 'all',
  status: 'all',
  department: 'all',
};

const initialState: FiltersState = {
  employee: defaultEmployeeFilters,
  auditLog: defaultAuditLogFilters,
  leave: defaultLeaveFilters,
  payroll: defaultPayrollFilters,
};

export const filtersSlice = createSlice({
  name: 'filters',
  initialState,
  reducers: {
    setEmployeeFilters: (state, action: PayloadAction<Partial<EmployeeFilters>>) => {
      state.employee = { ...state.employee, ...action.payload };
    },
    resetEmployeeFilters: (state) => {
      state.employee = defaultEmployeeFilters;
    },
    setAuditLogFilters: (state, action: PayloadAction<Partial<AuditLogFilters>>) => {
      state.auditLog = { ...state.auditLog, ...action.payload };
    },
    resetAuditLogFilters: (state) => {
      state.auditLog = defaultAuditLogFilters;
    },
    setLeaveFilters: (state, action: PayloadAction<Partial<LeaveFilters>>) => {
      state.leave = { ...state.leave, ...action.payload };
    },
    resetLeaveFilters: (state) => {
      state.leave = defaultLeaveFilters;
    },
    setPayrollFilters: (state, action: PayloadAction<Partial<PayrollFilters>>) => {
      state.payroll = { ...state.payroll, ...action.payload };
    },
    resetPayrollFilters: (state) => {
      state.payroll = defaultPayrollFilters;
    },
  },
});

export const {
  setEmployeeFilters,
  resetEmployeeFilters,
  setAuditLogFilters,
  resetAuditLogFilters,
  setLeaveFilters,
  resetLeaveFilters,
  setPayrollFilters,
  resetPayrollFilters,
} = filtersSlice.actions;

export const selectFiltersState = (state: RootState) => state.filters;
export const selectEmployeeFilters = (state: RootState) => state.filters.employee;
export const selectAuditLogFilters = (state: RootState) => state.filters.auditLog;
export const selectLeaveFilters = (state: RootState) => state.filters.leave;
export const selectPayrollFilters = (state: RootState) => state.filters.payroll;

export default filtersSlice.reducer;
