package com.dan.kenyanavalara.ui

import androidx.compose.foundation.layout.padding
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.filled.Dashboard
import androidx.compose.material.icons.filled.Notifications
import androidx.compose.material.icons.filled.Receipt
import androidx.compose.material.icons.filled.SwapHoriz
import androidx.compose.material3.Icon
import androidx.compose.material3.NavigationBar
import androidx.compose.material3.NavigationBarItem
import androidx.compose.material3.Scaffold
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.vector.ImageVector
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import androidx.lifecycle.viewmodel.compose.viewModel
import androidx.navigation.NavGraph.Companion.findStartDestination
import androidx.navigation.NavHostController
import androidx.navigation.compose.NavHost
import androidx.navigation.compose.composable
import androidx.navigation.compose.currentBackStackEntryAsState
import androidx.navigation.compose.rememberNavController
import com.dan.kenyanavalara.ui.screens.AlertsScreen
import com.dan.kenyanavalara.ui.screens.DashboardScreen
import com.dan.kenyanavalara.ui.screens.InvoicesScreen
import com.dan.kenyanavalara.ui.screens.LoginScreen
import com.dan.kenyanavalara.ui.screens.NewInvoiceScreen
import com.dan.kenyanavalara.ui.screens.ReconciliationScreen

object Routes {
    const val DASHBOARD = "dashboard"
    const val INVOICES = "invoices"
    const val NEW_INVOICE = "invoices/new"
    const val RECONCILE = "reconcile"
    const val ALERTS = "alerts"
}

private enum class Tab(val route: String, val label: String, val icon: ImageVector) {
    DASHBOARD(Routes.DASHBOARD, "Home", Icons.Filled.Dashboard),
    INVOICES(Routes.INVOICES, "Invoices", Icons.Filled.Receipt),
    RECONCILE(Routes.RECONCILE, "M-Pesa", Icons.Filled.SwapHoriz),
    ALERTS(Routes.ALERTS, "Alerts", Icons.Filled.Notifications),
}

@Composable
fun KenyanAvalaraApp(vm: AppViewModel = viewModel()) {
    val email by vm.userEmail.collectAsStateWithLifecycle()
    if (email == null) {
        LoginScreen(onLogin = vm::login)
    } else {
        MainScaffold(vm)
    }
}

private fun NavHostController.goToTab(route: String) = navigate(route) {
    popUpTo(graph.findStartDestination().id) { saveState = true }
    launchSingleTop = true
    restoreState = true
}

@Composable
private fun MainScaffold(vm: AppViewModel) {
    val nav = rememberNavController()
    val backStack by nav.currentBackStackEntryAsState()
    val route = backStack?.destination?.route

    Scaffold(
        bottomBar = {
            if (route != Routes.NEW_INVOICE) {
                NavigationBar {
                    Tab.entries.forEach { tab ->
                        NavigationBarItem(
                            selected = route == tab.route,
                            onClick = { nav.goToTab(tab.route) },
                            icon = { Icon(tab.icon, contentDescription = null) },
                            label = { Text(tab.label) },
                        )
                    }
                }
            }
        },
    ) { padding ->
        NavHost(
            navController = nav,
            startDestination = Routes.DASHBOARD,
            modifier = Modifier.padding(bottom = padding.calculateBottomPadding()),
        ) {
            composable(Routes.DASHBOARD) {
                DashboardScreen(vm, onNavigate = { nav.goToTab(it) }, onNewInvoice = { nav.navigate(Routes.NEW_INVOICE) })
            }
            composable(Routes.INVOICES) {
                InvoicesScreen(vm, onNewInvoice = { nav.navigate(Routes.NEW_INVOICE) })
            }
            composable(Routes.NEW_INVOICE) {
                NewInvoiceScreen(vm, onDone = { nav.popBackStack() })
            }
            composable(Routes.RECONCILE) { ReconciliationScreen(vm) }
            composable(Routes.ALERTS) { AlertsScreen(vm) }
        }
    }
}
