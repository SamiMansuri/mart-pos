import React, { useState, useEffect, useMemo } from 'react';
import { useNavigate } from 'react-router-dom';
import { purchasesApi } from '../api/api';
import {
  Box,
  Paper,
  Table,
  TableBody,
  TableCell,
  TableContainer,
  TableHead,
  TableRow,
  Typography,
  IconButton,
  Button,
  CircularProgress,
  Alert,
  Chip,
  TextField,
  InputAdornment,
} from '@mui/material';
import {
  Refresh as RefreshIcon,
  Visibility as VisibilityIcon,
  Search as SearchIcon,
  Clear as ClearIcon,
} from '@mui/icons-material';

const PurchasesList = () => {
  const navigate = useNavigate();
  const [purchases, setPurchases] = useState([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState(null);
  const [searchTerm, setSearchTerm] = useState('');

  useEffect(() => {
    fetchPurchases();
  }, []);

  const fetchPurchases = async () => {
    try {
      setLoading(true);
      const response = await purchasesApi.getAll();
      
      if (Array.isArray(response)) {
        setPurchases(response);
      } else {
        setPurchases(response.purchases || []);
      }
      setError(null);
    } catch (err) {
      setError(err.message || 'Failed to load purchases');
    } finally {
      setLoading(false);
    }
  };

  const handleView = (purchase) => {
    navigate(`/admin/purchases/${purchase.id}`);
  };

  const filteredPurchases = useMemo(() => {
    const q = searchTerm.trim().toLowerCase();
    if (!q) return purchases;

    return purchases.filter((p) => {
      const refId = `pur-${p.id}`;
      const supplier = (p.supplier_name || '').toLowerCase();
      const invoiceNo = (p.invoice_no || '').toLowerCase();
      const status = (p.payment_status || '').toLowerCase();
      const notes = (p.notes || '').toLowerCase();
      const dateStr = p.invoice_date ? new Date(p.invoice_date).toLocaleDateString().toLowerCase() : '';

      return (
        refId.includes(q) ||
        String(p.id).includes(q) ||
        supplier.includes(q) ||
        invoiceNo.includes(q) ||
        status.includes(q) ||
        notes.includes(q) ||
        dateStr.includes(q)
      );
    });
  }, [purchases, searchTerm]);

  const renderStatusChip = (status) => {
    switch (status) {
      case 'paid':
        return <Chip label="Paid" color="success" size="small" sx={{ fontWeight: 600 }} />;
      case 'partial':
        return <Chip label="Partial" color="warning" size="small" sx={{ fontWeight: 600 }} />;
      case 'unpaid':
      default:
        return <Chip label="Unpaid" color="error" size="small" sx={{ fontWeight: 600 }} />;
    }
  };

  if (error) {
    return (
      <Alert
        severity="error"
        action={
          <Button color="inherit" size="small" onClick={fetchPurchases}>
            Retry
          </Button>
        }
      >
        {error}
      </Alert>
    );
  }

  return (
    <Box>
      <Box
        sx={{
          display: 'flex',
          justifyContent: 'space-between',
          alignItems: 'center',
          mb: 3,
          flexWrap: 'wrap',
          gap: 2,
        }}
      >
        <Box>
          <Typography variant="h5" fontWeight={700} gutterBottom>
            Purchase History
          </Typography>
          <Typography variant="body2" color="text.secondary">
            {searchTerm.trim()
              ? `${filteredPurchases.length} of ${purchases.length} purchase records`
              : `${purchases.length} total purchase records`}
          </Typography>
        </Box>
        <Box sx={{ display: 'flex', gap: 1, alignItems: 'center', flexWrap: 'wrap' }}>
          <TextField
            size="small"
            placeholder="Search supplier, invoice no, or Ref ID..."
            value={searchTerm}
            onChange={(e) => setSearchTerm(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'Escape' && searchTerm) {
                setSearchTerm('');
              }
            }}
            sx={{ minWidth: { xs: '100%', sm: 280, md: 320 }, bgcolor: 'background.paper' }}
            InputProps={{
              startAdornment: (
                <InputAdornment position="start">
                  <SearchIcon fontSize="small" color="action" />
                </InputAdornment>
              ),
              endAdornment: searchTerm ? (
                <InputAdornment position="end">
                  <IconButton
                    size="small"
                    onClick={() => setSearchTerm('')}
                    title="Clear search"
                    edge="end"
                  >
                    <ClearIcon fontSize="small" />
                  </IconButton>
                </InputAdornment>
              ) : null,
            }}
          />
          <IconButton onClick={fetchPurchases} disabled={loading} title="Refresh">
            <RefreshIcon />
          </IconButton>
        </Box>
      </Box>

      <TableContainer
        component={Paper}
        sx={{ position: 'relative', overflowX: 'auto' }}
      >
        {loading && (
          <Box
            sx={{
              position: 'absolute',
              top: 0,
              left: 0,
              right: 0,
              bottom: 0,
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'center',
              bgcolor: 'rgba(255, 255, 255, 0.7)',
              zIndex: 1,
            }}
          >
            <CircularProgress />
          </Box>
        )}
        <Table>
          <TableHead>
            <TableRow>
              <TableCell>Ref ID</TableCell>
              <TableCell>Invoice Date</TableCell>
              <TableCell>Supplier</TableCell>
              <TableCell>Invoice No</TableCell>
              <TableCell align="right">Taxable</TableCell>
              <TableCell align="right">GST</TableCell>
              <TableCell align="right">Total Amount</TableCell>
              <TableCell align="center">Payment Status</TableCell>
              <TableCell align="center">Actions</TableCell>
            </TableRow>
          </TableHead>
          <TableBody>
            {filteredPurchases.length === 0 && !loading ? (
              <TableRow>
                <TableCell colSpan={9} align="center" sx={{ py: 8 }}>
                  <Typography variant="body2" color="text.secondary">
                    {searchTerm.trim()
                      ? `No purchases found matching "${searchTerm.trim()}"`
                      : 'No purchases found'}
                  </Typography>
                </TableCell>
              </TableRow>
            ) : (
              filteredPurchases.map((purchase) => (
                <TableRow key={purchase.id} hover>
                  <TableCell>
                    <Typography variant="body2" fontWeight={600}>
                      PUR-{purchase.id}
                    </Typography>
                  </TableCell>
                  <TableCell>
                    <Typography variant="body2">
                      {purchase.invoice_date ? new Date(purchase.invoice_date).toLocaleDateString() : '—'}
                    </Typography>
                  </TableCell>
                  <TableCell>
                    <Typography variant="body2">
                      {purchase.supplier_name || 'Unknown Supplier'}
                    </Typography>
                  </TableCell>
                  <TableCell>
                    <Typography variant="body2" color="text.secondary">
                      {purchase.invoice_no || '—'}
                    </Typography>
                  </TableCell>
                  <TableCell align="right">
                    <Typography variant="body2">
                      ₹{parseFloat(purchase.total_taxable || 0).toFixed(2)}
                    </Typography>
                  </TableCell>
                  <TableCell align="right">
                    <Typography variant="body2">
                      ₹{(parseFloat(purchase.total_cgst || 0) + parseFloat(purchase.total_sgst || 0)).toFixed(2)}
                    </Typography>
                  </TableCell>
                  <TableCell align="right">
                    <Typography variant="body2" fontWeight={600} color="primary.main">
                      ₹{parseFloat(purchase.total_amount || 0).toFixed(2)}
                    </Typography>
                  </TableCell>
                  <TableCell align="center">
                    {renderStatusChip(purchase.payment_status)}
                  </TableCell>
                  <TableCell align="center">
                    <IconButton
                      size="small"
                      color="primary"
                      onClick={() => handleView(purchase)}
                      title="View Details"
                    >
                      <VisibilityIcon />
                    </IconButton>
                  </TableCell>
                </TableRow>
              ))
            )}
          </TableBody>
        </Table>
      </TableContainer>
    </Box>
  );
};

export default PurchasesList;
